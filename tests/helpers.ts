import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { app } from '../src/worker/index';
import { resetDemo } from '../src/worker/seed';
import type { Env } from '../src/worker/env';

export async function makeEnv(extra: Partial<Env> = {}) {
  const mf = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response("ok") } }', d1Databases: { DB: 'test-db' } });
  const db = (await mf.getD1Database('DB')) as unknown as D1Database;
  const sql = readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');
  for (const stmt of sql.split(';')) {
    if (stmt.trim()) await db.prepare(stmt.trim().replace(/\s+/g, ' ')).run();
  }
  const env: Env = { DB: db, ...extra };
  return { env, mf, db };
}

export async function seeded(extra: Partial<Env> = {}) {
  const ctx = await makeEnv(extra);
  await resetDemo(ctx.env);
  return ctx;
}

export function api(env: Env) {
  const cookies = new Map<string, string>();
  return async (method: string, path: string, json?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers };
    if (json !== undefined) h['content-type'] = 'application/json';
    if (cookies.size) h.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await app.request(`http://localhost${path}`, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : undefined }, env);
    const set = res.headers.get('set-cookie');
    if (set) {
      const [kv] = set.split(';');
      const [k, ...v] = kv.split('=');
      if (/Max-Age=0|=;/.test(set) && !v.join('=')) cookies.delete(k);
      else cookies.set(k, v.join('='));
    }
    let data: any = null;
    try {
      data = await res.json();
    } catch {}
    return { status: res.status, data, headers: res.headers };
  };
}
