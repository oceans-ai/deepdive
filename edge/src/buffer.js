/**
 * Store and forward: readings are appended to segment files on disk (DATA_DIR/buffer, one JSON array a line:
 * [source, t, v]) and only removed once the platform has kept them. A restart, a power cut or a week without a link
 * loses nothing but what passes the cap (bufferMaxMB): then the oldest segments go first, counted as dropped.
 */
const fs = require('fs');
const path = require('path');

class SegmentBuffer {
  constructor(dir, maxMB = 2048) {
    this.dir = path.join(dir, 'buffer');
    fs.mkdirSync(this.dir, { recursive: true });
    this.maxBytes = maxMB * 1024 * 1024;
    this.current = null;
    this.lines = 0;
    this.dropped = 0;
    this.seq = 0;
    this.counts = new Map();                  // a closed segment → its readings
    // a segment left open by a stop or a power cut is sent like the others
    for (const f of fs.readdirSync(this.dir).filter(f => f.endsWith('.open'))) { fs.renameSync(path.join(this.dir, f), path.join(this.dir, f.replace(/\.open$/, '.ready'))); }
  }
  /** One reading kept. */
  add(source, t, v) {
    if (!this.current || this.lines >= 5000) { this.rotate(); }
    fs.appendFileSync(this.current, JSON.stringify([source, t, v]) + '\n');
    this.lines++;
  }
  /** One event (an operating state, an alarm raised or cleared) kept: sent to the platform's ot-events. */
  addEvent(event) {
    if (!this.current || this.lines >= 5000) { this.rotate(); }
    fs.appendFileSync(this.current, JSON.stringify({ e: event }) + '\n');
    this.lines++;
  }
  /** The segment being written closed, so it can be sent. */
  rotate() {
    if (this.current && this.lines) { const to = this.current.replace(/\.open$/, '.ready'); fs.renameSync(this.current, to); this.counts.set(to, this.lines); }
    else if (this.current) { try { fs.unlinkSync(this.current); } catch { /* none */ } }
    this.current = path.join(this.dir, `${String(Date.now()).padStart(14, '0')}-${String(this.seq++).padStart(6, '0')}.open`);
    this.lines = 0;
  }
  /** The closed segments, oldest first. */
  ready() {
    return fs.readdirSync(this.dir).filter(f => f.endsWith('.ready')).sort().map(f => path.join(this.dir, f));
  }
  /** Up to `max` lines from the oldest segments: { files, readings: [[source, t, v]], events: [{ source, t, … }] }. */
  take(max = 20000) {
    const files = [], readings = [], events = [];
    for (const f of this.ready()) {
      const rows = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      if (readings.length + events.length && readings.length + events.length + rows.length > max) { break; }
      files.push(f);
      for (const r of rows) { if (Array.isArray(r)) { readings.push(r); } else if (r.e) { events.push(r.e); } }
    }
    return { files, readings, events };
  }
  done(files) { for (const f of files) { this.counts.delete(f); try { fs.unlinkSync(f); } catch { /* gone */ } } }
  /** Segments the platform refused (not to be sent again), kept aside to look at. */
  reject(files) {
    const to = path.join(this.dir, '..', 'rejected');
    fs.mkdirSync(to, { recursive: true });
    for (const f of files) { this.counts.delete(f); try { fs.renameSync(f, path.join(to, path.basename(f))); } catch { /* gone */ } }
  }
  /** The oldest segments removed while the buffer is over its cap. */
  trim() {
    let files = this.ready(), bytes = files.reduce((s, f) => s + fs.statSync(f).size, 0);
    while (bytes > this.maxBytes && files.length) {
      const f = files.shift(), size = fs.statSync(f).size;
      this.dropped += fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length;
      fs.unlinkSync(f); this.counts.delete(f); bytes -= size;
    }
  }
  state() {
    const files = this.ready();
    let readings = this.lines, bytes = 0, oldest = null;
    for (const f of files) {
      bytes += fs.statSync(f).size;
      if (!this.counts.has(f)) { this.counts.set(f, fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length); }
      readings += this.counts.get(f);
    }
    if (files.length) { oldest = new Date(Number(path.basename(files[0]).slice(0, 14))).toISOString(); }
    return { readings, files: files.length, bytes, oldest, dropped: this.dropped };
  }
}
module.exports = { SegmentBuffer };
