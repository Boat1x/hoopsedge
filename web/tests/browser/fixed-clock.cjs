// Only loaded by the local, visibly labeled saved-snapshot browser harness.
if (process.env.HOOPSEDGE_ANALYSIS_FIXTURE === '1' && !process.env.VERCEL) {
  const NativeDate = Date;
  const epoch = NativeDate.parse('2026-11-02T23:00:00Z');
  global.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [epoch])); }
    static now() { return epoch; }
    static parse(value) { return NativeDate.parse(value); }
    static UTC(...args) { return NativeDate.UTC(...args); }
  };
}
