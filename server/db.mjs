// Postgres access + migrations (run automatically on boot). DATABASE_URL is provided by Railway (${{Postgres.DATABASE_URL}}).
import pg from 'pg';

pg.types.setTypeParser(20, v => (v === null ? null : Number(v))); // int8 -> number (ids/counters stay far below 2^53)
pg.types.setTypeParser(1700, v => (v === null ? null : Number(v))); // numeric -> number

export let pool = null;

const MIGRATIONS = [
  // 1: core schema
  `CREATE TABLE users (
     id BIGSERIAL PRIMARY KEY,
     telegram_id BIGINT UNIQUE,
     device_id TEXT UNIQUE,
     wallet_address TEXT UNIQUE,
     ton_address TEXT,
     display_name TEXT NOT NULL DEFAULT 'Commander',
     username TEXT,
     photo_url TEXT,
     referral_code TEXT UNIQUE NOT NULL,
     referred_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
     platform TEXT NOT NULL DEFAULT 'web',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
     banned BOOLEAN NOT NULL DEFAULT false,
     ban_reason TEXT,
     flags JSONB NOT NULL DEFAULT '{}'::jsonb,
     level INT NOT NULL DEFAULT 1,
     xp BIGINT NOT NULL DEFAULT 0,
     coins BIGINT NOT NULL DEFAULT 0,
     mars NUMERIC NOT NULL DEFAULT 0,
     colony_value BIGINT NOT NULL DEFAULT 0,
     lb_hidden BOOLEAN NOT NULL DEFAULT false
   );
   CREATE INDEX users_value_idx ON users (colony_value DESC);
   CREATE INDEX users_last_seen_idx ON users (last_seen DESC);
   CREATE INDEX users_created_idx ON users (created_at DESC);

   CREATE TABLE saves (
     user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     state JSONB NOT NULL,
     version INT NOT NULL DEFAULT 1,
     client_saved_at BIGINT,
     force_replace BOOLEAN NOT NULL DEFAULT false,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   );

   CREATE TABLE ledger (
     id BIGSERIAL PRIMARY KEY,
     user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     currency TEXT NOT NULL CHECK (currency IN ('coins','mars','gems')),
     amount NUMERIC NOT NULL,
     reason TEXT NOT NULL,
     source TEXT NOT NULL CHECK (source IN ('admin','topup','referral','system','anticheat','event')),
     actor TEXT,
     topup_id BIGINT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     delivered_at TIMESTAMPTZ
   );
   CREATE INDEX ledger_user_idx ON ledger (user_id, created_at DESC);
   CREATE INDEX ledger_undelivered_idx ON ledger (user_id) WHERE delivered_at IS NULL;

   CREATE TABLE topups (
     id BIGSERIAL PRIMARY KEY,
     user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     chain TEXT NOT NULL,
     tx_hash TEXT,
     order_ref TEXT,
     from_address TEXT,
     amount_usdt NUMERIC NOT NULL,
     coins INT NOT NULL,
     status TEXT NOT NULL CHECK (status IN ('pending','review','verified','rejected')),
     error TEXT,
     confirmations INT,
     reviewed_by TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     verified_at TIMESTAMPTZ,
     UNIQUE (chain, tx_hash),
     UNIQUE (chain, order_ref)
   );
   CREATE INDEX topups_status_idx ON topups (status, created_at DESC);

   CREATE TABLE missions (
     id BIGSERIAL PRIMARY KEY,
     key TEXT NOT NULL,
     name TEXT NOT NULL,
     goal INT NOT NULL CHECK (goal > 0),
     coins INT NOT NULL DEFAULT 0,
     mars INT NOT NULL DEFAULT 0,
     icon TEXT NOT NULL DEFAULT 'i_target',
     active BOOLEAN NOT NULL DEFAULT true,
     sort INT NOT NULL DEFAULT 0
   );

   CREATE TABLE events (
     id BIGSERIAL PRIMARY KEY,
     kind TEXT NOT NULL CHECK (kind IN ('event','announcement')),
     title TEXT NOT NULL,
     body TEXT NOT NULL DEFAULT '',
     starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     ends_at TIMESTAMPTZ,
     active BOOLEAN NOT NULL DEFAULT true,
     created_by TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   );

   CREATE TABLE guilds (
     id BIGSERIAL PRIMARY KEY,
     name TEXT NOT NULL UNIQUE,
     tag TEXT NOT NULL,
     emblem TEXT NOT NULL DEFAULT 'i_shield',
     description TEXT NOT NULL DEFAULT '',
     owner_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
     chest BIGINT NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   );
   CREATE TABLE guild_members (
     user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     guild_id BIGINT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
     role TEXT NOT NULL DEFAULT 'member',
     donated BIGINT NOT NULL DEFAULT 0,
     joined_at TIMESTAMPTZ NOT NULL DEFAULT now()
   );

   CREATE TABLE referrals (
     id BIGSERIAL PRIMARY KEY,
     referrer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     referee_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     rewarded_at TIMESTAMPTZ
   );

   CREATE TABLE daily_activity (
     user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     day DATE NOT NULL,
     PRIMARY KEY (user_id, day)
   );

   CREATE TABLE admin_sessions (
     token_hash TEXT PRIMARY KEY,
     username TEXT NOT NULL,
     csrf TEXT NOT NULL,
     ip TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     expires_at TIMESTAMPTZ NOT NULL
   );

   CREATE TABLE audit_log (
     id BIGSERIAL PRIMARY KEY,
     actor TEXT NOT NULL,
     action TEXT NOT NULL,
     target_user BIGINT,
     details JSONB NOT NULL DEFAULT '{}'::jsonb,
     ip TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   );
   CREATE INDEX audit_created_idx ON audit_log (created_at DESC);

   CREATE TABLE wallet_nonces (
     nonce TEXT PRIMARY KEY,
     user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   );

   INSERT INTO missions (key, name, goal, coins, mars, icon, sort) VALUES
     ('harvest','Harvest 10 crops',10,120,3,'wheat',1),
     ('deliver','Complete 3 drone deliveries',3,200,5,'hf_drone',2),
     ('produce','Produce 4 factory goods',4,150,4,'bread',3),
     ('market','Visit the NFT Marketplace',1,50,2,'token',4),
     ('invite','Invite a friend (share referral link)',1,100,5,'colonist_sci',5),
     ('milk','Collect milk 2 times',2,90,2,'milk',6);`,
  // 2: real guilds (caps, chest goal, case-insensitive names, chest claims) + NFT grants + referral tier rewards
  `ALTER TABLE ledger DROP CONSTRAINT IF EXISTS ledger_currency_check;
   ALTER TABLE ledger ADD CONSTRAINT ledger_currency_check CHECK (currency IN ('coins','mars','gems','nft'));
   ALTER TABLE ledger ADD COLUMN item TEXT;
   ALTER TABLE guilds ADD COLUMN member_cap INT NOT NULL DEFAULT 50;
   ALTER TABLE guilds ADD COLUMN chest_goal INT NOT NULL DEFAULT 5000;
   CREATE UNIQUE INDEX guilds_name_lower_idx ON guilds (lower(name));
   CREATE INDEX guild_members_guild_idx ON guild_members (guild_id);
   CREATE TABLE guild_chest_claims (
     user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     guild_id BIGINT REFERENCES guilds(id) ON DELETE SET NULL,
     ledger_id BIGINT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   );
   CREATE TABLE referral_tier_rewards (
     user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     tier INT NOT NULL,
     friends INT NOT NULL,
     reward JSONB NOT NULL DEFAULT '{}'::jsonb,
     ledger_ids BIGINT[] NOT NULL DEFAULT '{}',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (user_id, tier)
   );
   CREATE INDEX referral_tier_rewards_created_idx ON referral_tier_rewards (created_at DESC);`,
];

export async function initDb(url = process.env.DATABASE_URL) {
  if (!url) return null;
  const local = /localhost|127\.0\.0\.1|\.railway\.internal/.test(url) || /sslmode=disable/.test(url);
  pool = new pg.Pool({ connectionString: url, max: Number(process.env.PG_POOL || 10), ssl: local ? false : { rejectUnauthorized: false } });
  pool.on('error', e => console.error('pg pool error', e.message));
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727274)'); // one migrator at a time (rolling deploys)
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const { rows } = await c.query('SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations');
    for (let v = rows[0].v; v < MIGRATIONS.length; v++) {
      await c.query('BEGIN');
      try { await c.query(MIGRATIONS[v]); await c.query('INSERT INTO schema_migrations (version) VALUES ($1)', [v + 1]); await c.query('COMMIT'); console.log('migration', v + 1, 'applied'); }
      catch (e) { await c.query('ROLLBACK'); throw e; }
    }
  } finally { await c.query('SELECT pg_advisory_unlock(727274)').catch(() => {}); c.release(); }
  return pool;
}

export const q = (text, params) => pool.query(text, params);
export async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
export async function audit(db, actor, action, targetUser, details = {}, ip = null) {
  await (db || pool).query('INSERT INTO audit_log (actor, action, target_user, details, ip) VALUES ($1,$2,$3,$4,$5)', [actor, action, targetUser ?? null, details, ip]);
}
