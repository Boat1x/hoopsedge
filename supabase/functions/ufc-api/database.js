/** The small D1 contract used by OnlyFights, backed by transactional PostgreSQL.
 * Query text comes only from the checked-in core, never from HTTP input.
 */
export function postgresQuery(query) {
  const ignore = /^INSERT OR IGNORE INTO /i.test(query);
  let index = 0;
  let text = query.replace(/^INSERT OR IGNORE INTO /i, 'INSERT INTO ')
    .replace(/'(?:''|[^'])*'|`([^`]+)`|\?|\block\b/gi, (token, quoted) => {
      if (token.startsWith("'")) return token;
      if (quoted) return '"' + quoted + '"';
      if (token === '?') return '$' + (++index);
      return '"lock"';
    });
  if (ignore) text += ' ON CONFLICT DO NOTHING';
  return { text, parameters: index };
}

/** transact executes all statements on one connection, with role/search_path set locally. */
export function createDatabase(transact) {
  const statement = (query, args = []) => {
    const compiled = postgresQuery(query);
    const execute = async run => {
      if (compiled.parameters !== args.length) throw new Error('UFC SQL parameter mismatch');
      return run(compiled.text, args);
    };
    return {
      bind(...values) { return statement(query, values); },
      execute,
      async run() { const r = await transact(execute); return { meta: { changes: Number(r.count) } }; },
      async first() { const r = await transact(execute); return r.rows[0] ?? null; },
      async all() { const r = await transact(execute); return { results: r.rows }; },
    };
  };
  return {
    prepare: statement,
    batch(statements) {
      return transact(async run => {
        const result = [];
        for (const s of statements) {
          const r = await s.execute(run);
          result.push({ results: r.rows, meta: { changes: Number(r.count) } });
        }
        return result;
      });
    },
  };
}
