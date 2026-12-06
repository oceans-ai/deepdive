/**
 * Times and places as the app's records carry them (the live connection revives {"$time"} and {"$geo"} into these:
 * live-api.ts), in place of Firestore's Timestamp and GeoPoint, which the screens were written against: the same
 * fields and methods (seconds, nanoseconds, toDate, toMillis, isEqual; latitude, longitude).
 */
export class Timestamp {
  constructor(readonly seconds: number, readonly nanoseconds: number) { }

  static fromMillis(ms: number): Timestamp { return new Timestamp(Math.floor(ms / 1000), Math.round((ms - Math.floor(ms / 1000) * 1000) * 1e6)); }
  static fromDate(d: Date): Timestamp { return Timestamp.fromMillis(d.getTime()); }
  static now(): Timestamp { return Timestamp.fromMillis(Date.now()); }

  toMillis(): number { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  toDate(): Date { return new Date(this.toMillis()); }
  isEqual(o: any): boolean { return o instanceof Timestamp && o.seconds === this.seconds && o.nanoseconds === this.nanoseconds; }
  /** compares as a number (sorting, <, >) */
  valueOf(): number { return this.toMillis(); }
  toString(): string { return this.toDate().toISOString(); }
  toJSON(): { seconds: number, nanoseconds: number } { return { seconds: this.seconds, nanoseconds: this.nanoseconds }; }
}

export class GeoPoint {
  constructor(readonly latitude: number, readonly longitude: number) { }
  isEqual(o: any): boolean { return o instanceof GeoPoint && o.latitude === this.latitude && o.longitude === this.longitude; }
  toJSON(): { latitude: number, longitude: number } { return { latitude: this.latitude, longitude: this.longitude }; }
}
