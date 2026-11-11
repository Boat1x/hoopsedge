-- Existing service-only report writer; client roles retain read-only access.
alter table public.quant_reports drop constraint quant_reports_kind_check;
alter table public.quant_reports add constraint quant_reports_kind_check check(kind in ('publisher','performance','capture','settlement'));
alter table public.quant_reports add constraint quant_capture_shape check(kind<>'capture' or coalesce((
  report->>'schema'='slide-market-capture-v1' and lower(report->>'sport')=sport
  and jsonb_typeof(report->'estimates')='array' and jsonb_typeof(report->'offers')='array'
  and jsonb_typeof(report->'sourceEvents')='array' and report->>'source'='the-odds-api'
  and report->>'sourceSha256' ~ '^[a-f0-9]{64}$'),false));
