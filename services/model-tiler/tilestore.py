"""Tilesets stored as single archives (.3tz: a zip with tileset.json at its root) and read back by range.

Storing one object per tileset (rather than thousands of tile files) makes uploads fast and versions cheap.
Tiles are served by reading only the needed entry from the archive: one ranged read of the stored object, or a
read of a local copy once one has been made (ARCHIVE_CACHE_DIR); the archive's index is read once per version
and recently served tiles are kept in memory.
"""
import io
import os
import struct
import threading
import zipfile
import zlib
from collections import OrderedDict

import files                      # stored files on Cloud Storage or an S3 store (files.py)

BUCKET = files.BUCKET


def archive_path(model_id, version):
    return f'tilesets/{model_id}/{version}.3tz'


def pack(folder, target_file):
    """Zip a tileset folder (entries stored uncompressed: tiles are already compressed formats)."""
    with zipfile.ZipFile(target_file, 'w', compression=zipfile.ZIP_STORED, allowZip64=True) as z:
        for root, _, files in os.walk(folder):
            for name in files:
                full = os.path.join(root, name)
                z.write(full, os.path.relpath(full, folder))


def upload_archive(local_file, model_id, version):
    path = archive_path(model_id, version)
    size = files.upload(path, local_file, 'application/zip')
    if size != os.path.getsize(local_file):
        raise IOError(f'The stored tileset is incomplete ({size} of {os.path.getsize(local_file)} bytes)')
    return path


class RangeFile(io.RawIOBase):
    """A read-only, seekable file over a stored object, fetching byte ranges as zipfile asks for them."""

    def __init__(self, blob, size):
        self.blob, self.size, self.pos = blob, size, 0

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos

    def seek(self, offset, whence=io.SEEK_SET):
        self.pos = {io.SEEK_SET: offset, io.SEEK_CUR: self.pos + offset, io.SEEK_END: self.size + offset}[whence]
        return self.pos

    def readinto(self, b):
        if self.pos >= self.size:
            return 0
        end = min(self.pos + len(b), self.size) - 1
        data = self.blob.read(self.pos, end)
        b[:len(data)] = data
        self.pos += len(data)
        return len(data)


class ArchiveCache:
    """The index of open archives (entry name -> where its bytes are), by object path, least recently used
    dropped first. A tile is then one ranged read of exactly its bytes, with no lock, so many tiles load at once."""

    def __init__(self, size=32):
        self.size, self.items, self.lock = size, OrderedDict(), threading.Lock()

    def get(self, path):
        with self.lock:
            if path in self.items:
                self.items.move_to_end(path)
                return self.items[path]
        blob = files.stat(path)
        if blob is None:
            return None
        # a buffered reader keeps zipfile's many small reads of the central directory to a few ranged requests
        with zipfile.ZipFile(io.BufferedReader(RangeFile(blob, blob.size), buffer_size=256 * 1024)) as z:
            index = {i.filename: (i.header_offset, i.compress_size, i.compress_type, len(i.filename.encode()))
                     for i in z.infolist()}
        entry = (blob, index)
        with self.lock:
            self.items[path] = entry
            while len(self.items) > self.size:
                self.items.popitem(last=False)
        return entry


class TileCache:
    """Recently served tiles in memory (a tile is read by many viewers and on every revisit)."""

    def __init__(self, max_bytes=256 * 1024 * 1024):
        self.max_bytes, self.bytes, self.items, self.lock = max_bytes, 0, OrderedDict(), threading.Lock()

    def get(self, key):
        with self.lock:
            data = self.items.get(key)
            if data is not None:
                self.items.move_to_end(key)
            return data

    def put(self, key, data):
        if len(data) > self.max_bytes // 8:
            return
        with self.lock:
            if key in self.items:
                return
            self.items[key] = data
            self.bytes += len(data)
            while self.bytes > self.max_bytes:
                _, old = self.items.popitem(last=False)
                self.bytes -= len(old)


class DiskCache:
    """Whole archives copied to local disk in the background on first use, so tiles are read from a local file
    instead of one storage request each (much faster, and kinder to the Storage emulator, which reads the whole
    object for every ranged request). Off unless ARCHIVE_CACHE_DIR is set; oldest archives are removed beyond
    ARCHIVE_CACHE_GB. Archives never change (a new tiling is a new version), so a copy never goes stale."""

    def __init__(self, folder, max_gb):
        self.folder, self.max_bytes, self.lock, self.pending = folder, max_gb * 1024 ** 3, threading.Lock(), set()
        if folder:
            os.makedirs(folder, exist_ok=True)

    def local(self, path, blob):
        """The local copy's file name if it is there; otherwise start copying it and return None."""
        if not self.folder:
            return None
        target = os.path.join(self.folder, path.replace('/', '__'))
        if os.path.exists(target):
            os.utime(target)
            return target
        with self.lock:
            if path in self.pending:
                return None
            self.pending.add(path)
        threading.Thread(target=self._copy, args=(blob, target, path), daemon=True).start()
        return None

    def _copy(self, blob, target, path):
        try:
            self._make_room(blob.size)
            blob.download(target + '.part')
            if os.path.getsize(target + '.part') == blob.size:
                os.replace(target + '.part', target)
        except Exception:  # serving carries on with ranged reads
            pass
        finally:
            if os.path.exists(target + '.part'):
                os.remove(target + '.part')
            with self.lock:
                self.pending.discard(path)

    def _make_room(self, needed):
        files = [os.path.join(self.folder, f) for f in os.listdir(self.folder) if f.endswith('.3tz')]
        files.sort(key=os.path.getmtime)
        total = sum(os.path.getsize(f) for f in files)
        while files and total + needed > self.max_bytes:
            oldest = files.pop(0)
            total -= os.path.getsize(oldest)
            os.remove(oldest)


ARCHIVES = ArchiveCache()
TILES = TileCache(int(os.environ.get('TILE_CACHE_MB', '256')) * 1024 * 1024)
DISK = DiskCache(os.environ.get('ARCHIVE_CACHE_DIR'), float(os.environ.get('ARCHIVE_CACHE_GB', '10')))
SLACK = 512          # bytes read past the name for the local header's extra field (usually empty)


def read_entry(model_id, version, name):
    """Bytes of one file in a stored tileset, or None."""
    key = (model_id, version, name)
    data = TILES.get(key)
    if data is not None:
        return data
    entry = ARCHIVES.get(archive_path(model_id, version))
    if entry is None:
        return None
    blob, index = entry
    if name not in index:
        return None
    offset, size, method, name_len = index[name]
    local = DISK.local(archive_path(model_id, version), blob)

    def read(start, end):                 # inclusive end, as storage ranges
        if local:
            with open(local, 'rb') as f:
                f.seek(start)
                return f.read(end - start + 1)
        return blob.read(start, end)
    # local file header (30 bytes, then name and extra field) and the data, in one read
    chunk = read(offset, offset + 30 + name_len + SLACK + size - 1)
    n, m = struct.unpack('<HH', chunk[26:30])
    begin = 30 + n + m
    if begin + size > len(chunk):         # a longer extra field than expected
        chunk += read(offset + len(chunk), offset + begin + size - 1)
    data = chunk[begin:begin + size]
    if method == zipfile.ZIP_DEFLATED:    # tilesets made by other tools may compress entries
        data = zlib.decompress(data, -15)
    elif method != zipfile.ZIP_STORED:
        raise ValueError(f'Unsupported compression in the archive ({method})')
    TILES.put(key, data)
    return data
