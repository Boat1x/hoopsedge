-- Quotes can be recorded independently of a model publication. Existing RLS,
-- service-only writes and immutable report identifiers remain in force.
alter table public.quant_reports drop constraint quant_capture_shape;
alter table public.quant_reports add constraint quant_capture_shape check (
  kind <> 'capture' or coalesce((
    lower(report->>'sport') = sport
    and jsonb_typeof(report->'offers') = 'array'
    and jsonb_typeof(report->'sourceEvents') = 'array'
    and report->>'source' = 'the-odds-api'
    and report->>'sourceSha256' ~ '^[a-f0-9]{64}$'
    and (
      (sport <> 'nfl' and report->>'schema' = 'slide-market-capture-v1'
        and jsonb_typeof(report->'estimates') = 'array')
      or
      (((sport = 'nfl' and report->>'schema' = 'slide-nfl-market-capture-v1')
        or (sport in ('nba','nhl','nfl') and report->>'schema' = 'slide-game-market-capture-v1'))
        and jsonb_typeof(report->'exclusions') = 'object'
        and jsonb_typeof(report->'scheduledFor') = 'string'
        and jsonb_typeof(report->'receivedAt') = 'string'
        and jsonb_typeof(report->'computedAt') = 'string')
    )
  ), false)
);
