// Tiny key-value store: Neon Postgres when DATABASE_URL is set, else a local JSON file for dev.
import pg from 'pg';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const FILE = new URL('./data/local-db.json', import.meta.url);
let pool = null;
let local = {};

export async function initDb() {
  const url = process.env.DATABASE_URL;
  if (url) {
    // Clear startup errors for the usual paste mistakes; only the host is logged, never the password.
    const hint = "DATABASE_URL must be Neon's connection string: postgresql://user:password@ep-....neon.tech/neondb?sslmode=require";
    if (!/^postgres(ql)?:\/\//.test(url)) throw new Error(`DATABASE_URL does not start with postgresql://. ${hint}`);
    pool = new pg.Pool({ connectionString: url, max: 3 });
    pool.on('error', (e) => console.error('db idle client error', e.message)); // Neon drops idle connections
    await pool.query('create table if not exists kv (key text primary key, value jsonb not null, updated_at timestamptz not null default now())')
      .catch((e) => { throw new Error(`Cannot reach the database at ${new URL(url).hostname} (${e.code || e.message}). ${hint}`); });
    console.log('storage: postgres');
  } else {
    local = JSON.parse(await readFile(FILE, 'utf8').catch(() => '{}'));
    console.log('storage: data/local-db.json (set DATABASE_URL for Postgres)');
  }
}

export async function get(key) {
  if (!pool) return local[key] ?? null;
  const { rows } = await pool.query('select value from kv where key = $1', [key]);
  return rows[0]?.value ?? null;
}

export async function set(key, value) {
  if (!pool) {
    local[key] = value;
    await mkdir(new URL('./data/', import.meta.url), { recursive: true });
    return writeFile(FILE, JSON.stringify(local));
  }
  await pool.query(
    'insert into kv (key, value, updated_at) values ($1, $2, now()) on conflict (key) do update set value = excluded.value, updated_at = now()',
    [key, JSON.stringify(value)],
  );
}
