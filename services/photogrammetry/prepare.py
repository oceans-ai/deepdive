"""Photos made ready for an engine: smaller for the lighter settings, and fitted to the memory the engine may use
(texturing holds every photo at once; 172 photos of 12 MP need more than 6 GB at full size, at 2,000 px they don't):
shrunk down to 1,600 px at least, then, if still too many megapixels, an even spread in capture order is kept.

  Fast       longest side 2,000 px    a first look
  Standard   3,000 px
  High       as taken

The photos keep their EXIF (GPS, camera, lens: the engines place them by it; OpenDroneMap reads the real pixel size,
not EXIF's) and ICC profile. Ground control (gcp_list.txt: x y z px py image per line) has its pixel positions scaled
to match.
"""
import os

from PIL import Image

MAX_SIDE = {'fast': 2000, 'standard': 3000, 'high': None}
MIN_SIDE = 1600              # not smaller than this to fit memory: fewer photos instead
# what a gigabyte of the engine's memory holds, in photo megapixels (the bake-off: 172 photos of 3 MP fit 6 GB with
# room to spare; 172 of 12 MP did not); PHOTO_MP_PER_GB overrides it
MP_PER_GB = float(os.environ.get('PHOTO_MP_PER_GB', '100'))


def plan(names_sizes, preset, memory_bytes):
    """How to fit the photos in memory: the longest side to shrink them to (None: as taken) and which to use (every
    one, or an even spread in capture order). names_sizes: [(name, (w, h))] in capture order."""
    n = len(names_sizes)
    if not n:
        return None, []
    budget_mp = memory_bytes / (1 << 30) * MP_PER_GB
    side = MAX_SIDE.get(preset or 'fast', 2000)
    longest = max(max(wh) for _, wh in names_sizes)
    side = min(side or longest, longest)
    aspect = sum(min(wh) / max(wh) for _, wh in names_sizes) / n
    mp = lambda s: s * s * aspect / 1e6
    # smaller first (down to MIN_SIDE), then fewer
    while n * mp(side) > budget_mp and side > MIN_SIDE:
        side = max(MIN_SIDE, int(side * 0.9))
    keep = max(5, min(n, int(budget_mp / mp(side))))
    names = [x for x, _ in names_sizes]
    chosen = names if keep >= n else [names[round(i * (n - 1) / (keep - 1))] for i in range(keep)]
    return (side if side < longest else None), chosen


def downscale(images_dir, preset, memory_bytes=None):
    """Fits the photos to the preset and the memory: shrinks them in place, and when even that is too much, keeps an
    even spread in capture order (file name order) and moves the rest aside (to unused/). Returns {file name: scale}
    for those shrunk, and sets downscale.thinned to (kept, given)."""
    names = sorted(n for n in os.listdir(images_dir) if n.lower().endswith(('.jpg', '.jpeg', '.tif', '.tiff')))
    sizes = []
    for n in names:
        with Image.open(os.path.join(images_dir, n)) as im:
            sizes.append((n, im.size))
    limit, chosen = plan(sizes, preset, memory_bytes or (8 << 30))
    downscale.thinned = (len(chosen), len(names))
    if len(chosen) < len(names):
        os.makedirs(os.path.join(os.path.dirname(images_dir), 'unused'), exist_ok=True)
        keep = set(chosen)
        for n in names:
            if n not in keep:
                os.replace(os.path.join(images_dir, n), os.path.join(os.path.dirname(images_dir), 'unused', n))
    scales = {}
    if not limit:
        return scales
    for name in chosen:
        if not name.lower().endswith(('.jpg', '.jpeg')):
            continue
        path = os.path.join(images_dir, name)
        with Image.open(path) as im:
            w, h = im.size
            if max(w, h) <= limit:
                continue
            k = limit / max(w, h)
            exif, icc = im.info.get('exif'), im.info.get('icc_profile')
            small = im.resize((round(w * k), round(h * k)), Image.LANCZOS)
        extra = {k2: v for k2, v in (('exif', exif), ('icc_profile', icc)) if v}
        small.save(path, 'JPEG', quality=92, **extra)
        scales[name] = k
    return scales


def scale_gcp(gcp_path, scales, folder=None):
    """Ground control's pixel positions scaled for the shrunken photos (the first line is the CRS); marks on photos
    no longer in the folder (left out to fit the memory) dropped."""
    if not os.path.exists(gcp_path):
        return
    present = set(os.listdir(folder)) if folder else None
    lines = open(gcp_path).read().splitlines()
    out = lines[:1]
    for line in lines[1:]:
        parts = line.split()
        if len(parts) >= 6 and present is not None and parts[5] not in present:
            continue
        if len(parts) >= 6 and parts[5] in (scales or {}):
            k = scales[parts[5]]
            parts[3], parts[4] = f'{float(parts[3]) * k:.2f}', f'{float(parts[4]) * k:.2f}'
            line = '\t'.join(parts)
        out.append(line)
    open(gcp_path, 'w').write('\n'.join(out) + '\n')
