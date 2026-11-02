-- hoopsedge: a run in the ledger is complete or it isn't there.
--
-- The ingest function refuses a publish without a price time, seed and stored
-- candidate file. These constraints say the same in the table, so no path
-- around the function (or a future bug in it) can record a run that can't be
-- accounted for. The two runs already recorded satisfy them.

alter table public.runs
  alter column published_by set not null,
  alter column prices_at set not null,
  alter column seed set not null,
  alter column candidates_path set not null,
  alter column candidates_sha256 set not null,
  alter column n_candidates set not null,
  add constraint runs_candidates_sha256_hex check (candidates_sha256 ~ '^[0-9a-f]{64}$'),
  add constraint runs_n_candidates_nonneg check (n_candidates >= 0);
