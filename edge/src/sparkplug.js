/**
 * Sparkplug B payloads read (docs/EDGE.md): a small protobuf reader for the parts of the Sparkplug B Payload message the
 * gateway uses (timestamp, seq, metrics: name, alias, timestamp, datatype, flags and the scalar values), so the gateway
 * needs no protobuf library. Field numbers and datatypes as in the Sparkplug B specification (Eclipse Sparkplug 3.0).
 * Data sets, templates and arrays are skipped (no number to keep).
 */
const TYPES = { 1: 'Int8', 2: 'Int16', 3: 'Int32', 4: 'Int64', 5: 'UInt8', 6: 'UInt16', 7: 'UInt32', 8: 'UInt64', 9: 'Float', 10: 'Double', 11: 'Boolean',
                12: 'String', 13: 'DateTime', 14: 'Text' };

class Reader {
  constructor(buf) { this.b = buf; this.i = 0; }
  done() { return this.i >= this.b.length; }
  varint() {                                     // as a BigInt: 64-bit values stay exact
    let r = 0n, shift = 0n, byte;
    do {
      if (this.i >= this.b.length) { throw new Error('a truncated payload'); }
      byte = this.b[this.i++];
      r |= BigInt(byte & 0x7f) << shift; shift += 7n;
    } while (byte & 0x80);
    return r;
  }
  bytes() { const n = Number(this.varint()); const s = this.b.subarray(this.i, this.i + n); this.i += n; return s; }
  skip(wire) {
    if (wire === 0) { this.varint(); } else if (wire === 1) { this.i += 8; } else if (wire === 2) { this.bytes(); } else if (wire === 5) { this.i += 4; }
    else { throw new Error(`protobuf wire type ${wire} not expected`); }
  }
}

/**
 * A metric's value by its datatype. Data messages may leave the datatype out (it is in the birth): the caller gives the
 * birth's then (an Int16 of -5 travels as 4294967291 and only its datatype says it is -5).
 */
function valueOf(raw, datatype) {
  if (!raw) { return null; }
  const t = datatype;
  if (raw.kind === 'int') {
    const u = Number(raw.v & 0xffffffffn);
    return t === 1 ? (u << 24) >> 24 : t === 2 ? (u << 16) >> 16 : t === 3 ? u | 0 : u;
  }
  if (raw.kind === 'long') { return t === 4 || t === 13 ? Number(BigInt.asIntN(64, raw.v)) : Number(BigInt.asUintN(64, raw.v)); }
  return raw.v;
}

function metric(buf) {
  const r = new Reader(buf), m = { name: null, alias: null, timestamp: null, datatype: null, isNull: false, isHistorical: false, value: null };
  let raw = null;
  while (!r.done()) {
    const key = Number(r.varint()), field = key >> 3, wire = key & 7;
    switch (field) {
      case 1: m.name = r.bytes().toString('utf8'); break;
      case 2: m.alias = Number(r.varint()); break;
      case 3: m.timestamp = Number(r.varint()); break;
      case 4: m.datatype = Number(r.varint()); break;
      case 5: m.isHistorical = r.varint() !== 0n; break;
      case 6: r.varint(); break;
      case 7: m.isNull = r.varint() !== 0n; break;
      case 10: raw = { kind: 'int', v: r.varint() }; break;
      case 11: raw = { kind: 'long', v: r.varint() }; break;
      case 12: raw = { kind: 'float', v: r.b.readFloatLE(r.i) }; r.i += 4; break;
      case 13: raw = { kind: 'double', v: r.b.readDoubleLE(r.i) }; r.i += 8; break;
      case 14: raw = { kind: 'bool', v: r.varint() !== 0n }; break;
      case 15: raw = { kind: 'string', v: r.bytes().toString('utf8') }; break;
      default: r.skip(wire);
    }
  }
  m.raw = raw && !m.isNull ? raw : null;
  m.value = valueOf(m.raw, m.datatype);
  m.type = TYPES[m.datatype] || `type ${m.datatype}`;
  return m;
}

/** A Sparkplug B payload: { timestamp, seq, metrics: [{ name, alias, timestamp, datatype, type, value, isNull, isHistorical }] }. */
function decode(buf) {
  const r = new Reader(Buffer.isBuffer(buf) ? buf : Buffer.from(buf)), out = { timestamp: null, seq: null, metrics: [] };
  while (!r.done()) {
    const key = Number(r.varint()), field = key >> 3, wire = key & 7;
    if (field === 1 && wire === 0) { out.timestamp = Number(r.varint()); }
    else if (field === 2 && wire === 2) { out.metrics.push(metric(r.bytes())); }
    else if (field === 3 && wire === 0) { out.seq = Number(r.varint()); }
    else { r.skip(wire); }
  }
  return out;
}

/** A Sparkplug topic: spBv1.0/<group>/<type>/<edge node>[/<device>]. */
function topicOf(topic) {
  const p = topic.split('/');
  if (p[0] !== 'spBv1.0' || p.length < 4) { return null; }
  return { group: p[1], type: p[2], node: p[3], device: p[4] || null };
}
module.exports = { decode, topicOf, valueOf };
