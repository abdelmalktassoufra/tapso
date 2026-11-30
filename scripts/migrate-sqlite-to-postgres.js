#!/usr/bin/env node
require('dotenv').config();
'use strict';

// One-time import. Explicit source IDs (including users.id) are retained.
// This importer intentionally refuses a non-empty destination to prevent
// accidental duplicate imports or merging unrelated production data.
const Database = require('better-sqlite3');
const { Pool } = require('pg');
const path = require('path');

const sqlitePath = process.env.SQLITE_PATH || path.resolve(process.cwd(), 'data/tapso.db');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true'
    ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' }
    : undefined,
  max: 2,
  connectionTimeoutMillis: 10000
});

const schema = `
CREATE TABLE IF NOT EXISTS profiles (
 id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT, title TEXT, company TEXT, bio TEXT,
 phone TEXT, whatsapp TEXT, email TEXT, location TEXT, logo TEXT, photo TEXT, cover TEXT,
 color TEXT, lang TEXT DEFAULT 'fr', links TEXT DEFAULT '', customer TEXT, active INTEGER DEFAULT 1,
 created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS cards (
 code TEXT PRIMARY KEY, profile_id BIGINT REFERENCES profiles(id) ON DELETE SET NULL,
 status TEXT DEFAULT 'active', created TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS events (
 id BIGSERIAL PRIMARY KEY, profile_id BIGINT REFERENCES profiles(id) ON DELETE SET NULL,
 type TEXT, ref TEXT, ts TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS users (
 id BIGSERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, hash TEXT NOT NULL,
 email TEXT DEFAULT '', role TEXT DEFAULT 'admin', active INTEGER DEFAULT 1,
 profile_id BIGINT REFERENCES profiles(id) ON DELETE SET NULL, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS resets (
 h TEXT PRIMARY KEY, uid BIGINT REFERENCES users(id) ON DELETE CASCADE, exp BIGINT
);
CREATE INDEX IF NOT EXISTS idx_events_profile_ts ON events(profile_id, ts);
CREATE INDEX IF NOT EXISTS idx_cards_profile ON cards(profile_id);
CREATE INDEX IF NOT EXISTS idx_users_profile ON users(profile_id);
`;

const importPlan = {
  profiles: ['id','slug','name','title','company','bio','phone','whatsapp','email','location','logo','photo','cover','color','lang','links','customer','active'],
  cards: ['code','profile_id','status','created'],
  events: ['id','profile_id','type','ref','ts'],
  settings: ['k','v'],
  users: ['id','username','hash','email','role'],
  resets: ['h','uid','exp']
};
const serials = [['profiles','id'], ['events','id'], ['users','id']];
const quoteIdent = (v) => `"${v.replace(/"/g, '""')}"`;

(async () => {
  const client = await pool.connect();
  try {
    await client.query(schema);

    // Refuse to merge: this guarantees a rerun cannot duplicate records.
    const occupied = [];
    for (const table of Object.keys(importPlan)) {
      const { rows } = await client.query(`SELECT COUNT(*)::bigint AS n FROM ${quoteIdent(table)}`);
      if (Number(rows[0].n) > 0) occupied.push(`${table}=${rows[0].n}`);
    }
    if (occupied.length) {
      throw new Error(`Destination is not empty (${occupied.join(', ')}). Import refused; use a fresh database or explicitly reconcile data first.`);
    }

    const integrity = sqlite.pragma('integrity_check');
    if (integrity.length && integrity.some(row => Object.values(row)[0] !== 'ok')) {
      throw new Error('SQLite integrity_check failed; source database is not safe to import.');
    }
    const hasTable = (table) => !!sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
    const sourceColumns = {};
    const sourceRows = {};
    for (const [table, wanted] of Object.entries(importPlan)) {
      if (!hasTable(table)) { sourceRows[table] = []; continue; }
      const available = new Set(sqlite.pragma(`table_info(${table})`).map(c => c.name));
      sourceColumns[table] = wanted.filter(c => available.has(c));
      sourceRows[table] = sqlite.prepare(`SELECT * FROM ${quoteIdent(table)}`).all();
    }

    // Validate reset references before opening the destination transaction.
    if (sourceRows.resets.length && sourceRows.users.length) {
      const userIds = new Set(sourceRows.users.map(u => String(u.id)));
      const orphan = sourceRows.resets.find(r => r.uid != null && !userIds.has(String(r.uid)));
      if (orphan) throw new Error(`SQLite resets row ${orphan.h} references missing users.id=${orphan.uid}`);
    }

    await client.query('BEGIN');
    const imported = {};
    for (const table of Object.keys(importPlan)) {
      const cols = sourceColumns[table] || [];
      const rows = sourceRows[table] || [];
      imported[table] = rows.length;
      if (!rows.length || !cols.length) {
        console.log(`${table}: ${rows.length} rows`);
        continue;
      }
      const colSql = cols.map(quoteIdent).join(',');
      const valuesSql = cols.map((_, i) => `$${i + 1}`).join(',');
      const insert = `INSERT INTO ${quoteIdent(table)} (${colSql}) VALUES (${valuesSql})`;
      for (const row of rows) await client.query(insert, cols.map(col => row[col]));
      console.log(`${table}: ${rows.length} rows imported`);
    }

    // Preserve user IDs and verify their reset-token relationships.
    if (sourceColumns.users?.includes('id')) {
      const expected = sourceRows.users.map(r => String(r.id)).sort();
      const actual = (await client.query('SELECT id::text FROM users ORDER BY id')).rows.map(r => r.id).sort();
      if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('Imported users.id values differ from SQLite source.');
    }
    if (sourceRows.resets.length) {
      const bad = await client.query('SELECT r.h, r.uid FROM resets r LEFT JOIN users u ON u.id=r.uid WHERE r.uid IS NOT NULL AND u.id IS NULL LIMIT 1');
      if (bad.rowCount) throw new Error(`Foreign-key verification failed for reset token ${bad.rows[0].h}`);
    }

    // Explicit IDs bypass sequences; advance each sequence to MAX(id).
    for (const [table, col] of serials) {
      await client.query(
        `SELECT setval(pg_get_serial_sequence($1,$2), COALESCE((SELECT MAX(${quoteIdent(col)}) FROM ${quoteIdent(table)}), 1), EXISTS(SELECT 1 FROM ${quoteIdent(table)}))`,
        [table, col]
      );
    }

    // Final row-count check before commit.
    for (const table of Object.keys(importPlan)) {
      const actual = Number((await client.query(`SELECT COUNT(*)::bigint n FROM ${quoteIdent(table)}`)).rows[0].n);
      if (actual !== imported[table]) throw new Error(`${table} row-count mismatch: expected ${imported[table]}, got ${actual}`);
    }
    await client.query('COMMIT');
    console.log('Migration committed. Source primary keys, card codes, profile slugs, and reset user references were preserved.');
    console.log('The importer is intentionally non-repeatable against a populated target; a second run safely refuses the import.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    sqlite.close();
    await pool.end();
  }
})().catch(error => {
  console.error('SQLite migration failed:', error.message);
  process.exit(1);
});
