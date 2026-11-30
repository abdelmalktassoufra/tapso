'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const databaseUrl = process.env.TEST_MIGRATION_DATABASE_URL;
let Database, Pool;
try { Database = require('better-sqlite3'); Pool = require('pg').Pool; } catch {}
const enabled = !!(databaseUrl && Database && Pool && process.env.ALLOW_DESTRUCTIVE_TEST_DB === 'true');

test('real SQLite-to-PostgreSQL import preserves user IDs, reset links, and sequences', { skip: !enabled }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapso-migration-test-'));
  const sqlitePath = path.join(dir, 'fixture.db');
  const sqlite = new Database(sqlitePath);
  sqlite.exec(`
    CREATE TABLE profiles(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT);
    CREATE TABLE cards(code TEXT PRIMARY KEY, profile_id INTEGER, status TEXT, created TEXT);
    CREATE TABLE events(id INTEGER PRIMARY KEY, profile_id INTEGER, type TEXT, ref TEXT, ts TEXT);
    CREATE TABLE settings(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT UNIQUE, hash TEXT, email TEXT, role TEXT);
    CREATE TABLE resets(h TEXT PRIMARY KEY, uid INTEGER, exp INTEGER);
  `);
  sqlite.prepare('INSERT INTO profiles(id,slug,name) VALUES(?,?,?)').run(91, 'legacy-profile', 'Legacy');
  sqlite.prepare('INSERT INTO cards(code,profile_id,status,created) VALUES(?,?,?,?)').run('OLD-NFC-001', 91, 'active', '2025-01-01 00:00:00');
  sqlite.prepare('INSERT INTO events(id,profile_id,type,ref,ts) VALUES(?,?,?,?,?)').run(71, 91, 'scan', 'OLD-NFC-001', '2025-01-02 00:00:00');
  sqlite.prepare('INSERT INTO users(id,username,hash,email,role) VALUES(?,?,?,?,?)').run(41, 'legacy-admin', 'salt:hash', 'admin@example.test', 'admin');
  sqlite.prepare('INSERT INTO resets(h,uid,exp) VALUES(?,?,?)').run('reset-token-hash', 41, 1999999999999);
  sqlite.close();

  const run = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts/migrate-sqlite-to-postgres.js')], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: databaseUrl, SQLITE_PATH: sqlitePath }
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);

  const pool = new Pool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined });
  try {
    const user = await pool.query('SELECT id FROM users WHERE username=$1', ['legacy-admin']);
    assert.equal(String(user.rows[0].id), '41');
    const reset = await pool.query('SELECT uid FROM resets WHERE h=$1', ['reset-token-hash']);
    assert.equal(String(reset.rows[0].uid), '41');
    const profile = await pool.query('SELECT id,slug FROM profiles WHERE id=91');
    assert.equal(profile.rows[0].slug, 'legacy-profile');
    const card = await pool.query('SELECT code,profile_id FROM cards WHERE code=$1', ['OLD-NFC-001']);
    assert.equal(String(card.rows[0].profile_id), '91');
    const next = await pool.query("SELECT nextval(pg_get_serial_sequence('users','id')) AS id");
    assert.ok(Number(next.rows[0].id) > 41);
  } finally {
    await pool.end();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
