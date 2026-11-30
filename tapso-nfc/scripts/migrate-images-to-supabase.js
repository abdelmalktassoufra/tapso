#!/usr/bin/env node
require('dotenv').config();
'use strict';

// Migrates only local image references. Existing HTTP(S) references are kept.
// A destination URL already pointing at this bucket is treated as completed,
// making safe reruns possible without uploading duplicate objects.
const Database = require('better-sqlite3');
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.resolve(process.cwd(), 'data'));
const SQLITE_PATH = process.env.SQLITE_PATH || path.join(DATA_DIR, 'tapso.db');
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = process.env.SUPABASE_STORAGE_BUCKET;
if (!SUPABASE_URL || !SERVICE_KEY || !BUCKET || !process.env.DATABASE_URL) {
  throw new Error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET and DATABASE_URL');
}
const base = SUPABASE_URL.replace(/\/$/, '');
const bucketPath = encodeURIComponent(BUCKET);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true'
    ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' }
    : undefined,
  max: 2,
  connectionTimeoutMillis: 10000
});
const sqlite = new Database(SQLITE_PATH, { readonly: true, fileMustExist: true });
const publicPrefix = `${base}/storage/v1/object/public/${bucketPath}/`;

function objectUrl(key) {
  return `${publicPrefix}${key.split('/').map(encodeURIComponent).join('/')}`;
}
async function upload(filePath, kind) {
  const key = `${kind}/${crypto.randomBytes(18).toString('hex')}.webp`;
  const data = await sharp(filePath).rotate()
    .resize({ width: kind === 'cover' ? 1200 : 600, withoutEnlargement: true })
    .webp({ quality: 78 }).toBuffer();
  const endpoint = `${base}/storage/v1/object/${bucketPath}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SERVICE_KEY}`,
      apikey: SERVICE_KEY,
      'Content-Type': 'image/webp',
      'x-upsert': 'false'
    },
    body: data
  });
  if (!response.ok) throw new Error(`Supabase upload failed (${response.status}): ${await response.text()}`);
  return { key, url: objectUrl(key) };
}

(async () => {
  const client = await pool.connect();
  try {
    const profiles = sqlite.prepare('SELECT id, logo, photo, cover FROM profiles ORDER BY id').all();
    let uploaded = 0, alreadyRemote = 0, missing = 0;
    for (const profile of profiles) {
      for (const column of ['logo', 'photo', 'cover']) {
        const oldRef = profile[column];
        if (!oldRef) continue;
        if (/^https?:\/\//i.test(oldRef)) { alreadyRemote++; continue; }
        const current = await client.query(`SELECT ${column} AS value FROM profiles WHERE id=$1`, [profile.id]);
        if (!current.rowCount) throw new Error(`Target PostgreSQL profile ${profile.id} is missing; migrate SQLite data first`);
        if (String(current.rows[0].value || '').startsWith(publicPrefix)) { alreadyRemote++; continue; }
        if (current.rows[0].value !== oldRef) throw new Error(`Target profile ${profile.id} ${column} does not match the SQLite source; refusing to overwrite`);
        const uploadRoot = path.resolve(DATA_DIR, 'uploads');
        const filePath = path.resolve(uploadRoot, path.basename(String(oldRef)));
        if (!filePath.startsWith(uploadRoot + path.sep) || !fs.existsSync(filePath)) {
          console.warn(`Missing local ${column} for profile ${profile.id}: ${oldRef}`);
          missing++;
          continue;
        }
        const result = await upload(filePath, column);
        try {
          await client.query('BEGIN');
          const update = await client.query(
            `UPDATE profiles SET ${column}=$1 WHERE id=$2 AND ${column}=$3`,
            [result.url, profile.id, oldRef]
          );
          if (update.rowCount !== 1) throw new Error(`Profile ${profile.id} ${column} changed during migration; URL not overwritten`);
          await client.query('COMMIT');
          uploaded++;
          console.log(`Profile ${profile.id} ${column}: uploaded`);
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {});
          // Remove an unreferenced object if the database update failed.
          const deleteUrl = `${base}/storage/v1/object/${bucketPath}/${result.key.split('/').map(encodeURIComponent).join('/')}`;
          await fetch(deleteUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY } }).catch(() => {});
          throw error;
        }
      }
    }
    console.log(JSON.stringify({ uploaded, alreadyRemote, missing }, null, 2));
    if (missing) process.exitCode = 2;
    console.log('Keep the original uploads directory until every image URL has been verified.');
  } finally {
    client.release();
    sqlite.close();
    await pool.end();
  }
})().catch(error => {
  console.error('Image migration failed:', error.message);
  process.exit(1);
});
