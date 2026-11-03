// Only loaded by the local, visibly labeled saved-snapshot browser harness.
if (process.env.HOOPSEDGE_ANALYSIS_FIXTURE === '1' && !process.env.VERCEL) {
  const NativeDate = Date;
  const epoch = NativeDate.parse(process.env.HOOPSEDGE_DATE_FIXTURE === '1' ? '2026-11-03T17:00:00Z' : '2026-11-02T23:00:00Z');
  const current = () => {
    if (process.env.HOOPSEDGE_DATE_FIXTURE === '1' && process.env.HOOPSEDGE_TEST_CLOCK_FILE) {
      try { return NativeDate.parse(require('node:fs').readFileSync(process.env.HOOPSEDGE_TEST_CLOCK_FILE, 'utf8').trim()); } catch { /* initial test startup */ }
    }
    return epoch;
  };
  global.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [current()])); }
    static now() { return current(); }
    static parse(value) { return NativeDate.parse(value); }
    static UTC(...args) { return NativeDate.UTC(...args); }
  };
}
