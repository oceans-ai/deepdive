/**
 * Where each point was read up to (DATA_DIR/cursors/<connector>.json: { source: ISO time }), so after a restart or a
 * long outage a historian connector carries on from there: the historian has the history, nothing is missed.
 */
const fs = require('fs');
const path = require('path');

class Cursors {
  constructor(dir, connectorId) {
    fs.mkdirSync(path.join(dir, 'cursors'), { recursive: true });
    this.file = path.join(dir, 'cursors', `${connectorId}.json`);
    try { this.v = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.v = {}; }
  }
  get(source) { return this.v[source] || null; }
  set(source, iso) { this.v[source] = iso; }
  save() { fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.v)); fs.renameSync(this.file + '.tmp', this.file); }
}
module.exports = { Cursors };
