// Base de données : PostgreSQL (Railway) si DATABASE_URL existe,
// sinon une base PostgreSQL embarquée dans le dossier ./data (pour les tests).
import fs from "node:fs";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS cabines (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  operators TEXT NOT NULL DEFAULT 'orange,mtn,moov',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  available BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  cabine_id INTEGER,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  client_token TEXT NOT NULL,
  operator TEXT NOT NULL,
  phone TEXT NOT NULL,
  amount INTEGER NOT NULL,
  fee INTEGER NOT NULL,
  total INTEGER NOT NULL,
  commission INTEGER NOT NULL DEFAULT 0,
  wave_phone TEXT,
  status TEXT NOT NULL,
  incident TEXT,
  cabine_id INTEGER,
  reference TEXT,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_claimed_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  done_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  confirmed_by TEXT,
  cancelled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'credit';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS label TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pay_ref TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payer_phone TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS auto_paid BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS orders_payref_uq ON orders (upper(pay_ref)) WHERE pay_ref IS NOT NULL;
CREATE TABLE IF NOT EXISTS receipts (
  order_id INTEGER PRIMARY KEY,
  mime TEXT NOT NULL,
  data BYTEA NOT NULL,
  hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS receipts_hash_idx ON receipts(hash);
CREATE TABLE IF NOT EXISTS blocked (
  phone TEXT PRIMARY KEY,
  reason TEXT,
  order_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS pending BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS gerant TEXT;
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS commune TEXT;
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS wave_phone TEXT;
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS reunion TEXT;
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS cgu_version TEXT;
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS cgu_accepted_at TIMESTAMPTZ;
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS cgu_ip TEXT;
ALTER TABLE cabines ADD COLUMN IF NOT EXISTS non_honorees INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders(status);
CREATE INDEX IF NOT EXISTS orders_cabine_idx ON orders(cabine_id);
CREATE TABLE IF NOT EXISTS order_events (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settlements (
  id SERIAL PRIMARY KEY,
  cabine_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT,
  reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export async function openDb() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: /sslmode=require/.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : false,
      max: 10
    });
    await pool.query(SCHEMA);
    return {
      persistent: true,
      mode: "postgresql",
      q: (text, params = []) => pool.query(text, params),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await fn((t, p = []) => client.query(t, p));
          await client.query("COMMIT");
          return result;
        } catch (e) {
          await client.query("ROLLBACK").catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      }
    };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.DATA_DIR || "./data/pgdata";
  fs.mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir);
  await db.exec(SCHEMA);
  return {
    persistent: false,
    mode: "embarquée",
    q: (text, params = []) => db.query(text, params),
    tx: (fn) => db.transaction((t) => fn((text, params = []) => t.query(text, params)))
  };
}
