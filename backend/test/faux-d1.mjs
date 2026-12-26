// Imite D1 avec SQLite, pour les tests
import { DatabaseSync } from 'node:sqlite';
export function fauxD1() {
  const db = new DatabaseSync(':memory:');
  const conv = v => v instanceof ArrayBuffer ? new Uint8Array(v) : v;
  const st = (sql, args = []) => ({
    bind: (...a) => st(sql, a.map(conv)),
    first: async () => { const r = db.prepare(sql).get(...args); if (r?.data instanceof Uint8Array) r.data = [...r.data]; return r ?? null; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: s => st(s), batch: async l => { for (const s of l) await s.run(); } };
}
