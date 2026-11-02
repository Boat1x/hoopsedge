// Loaded ONLY by the local browser-test server. Production time gates are untouched.
const NativeDate = Date;
const now = NativeDate.parse('2026-11-02T22:05:00Z');
global.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
  static parse(value) { return NativeDate.parse(value); }
  static UTC(...args) { return NativeDate.UTC(...args); }
};
