'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
let sharp;
try { sharp = require('sharp'); } catch {}
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const bucket = process.env.SUPABASE_STORAGE_BUCKET;
const imagePath = process.env.TEST_SUPABASE_IMAGE_PATH;
const enabled = !!(url && key && bucket && imagePath && sharp && fs.existsSync(imagePath));

test('real Supabase Storage upload, public fetch, and cleanup', { skip: !enabled }, async () => {
  const base = url.replace(/\/$/, '');
  const objectKey = `integration-test/${crypto.randomBytes(16).toString('hex')}.webp`;
  const bucketPath = encodeURIComponent(bucket);
  const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
  const bytes = await sharp(imagePath).rotate().resize({ width: 320, withoutEnlargement: true }).webp().toBuffer();
  const upload = await fetch(`${base}/storage/v1/object/${bucketPath}/${encodedKey}`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'image/webp', 'x-upsert': 'false' }, body: bytes
  });
  assert.ok(upload.ok, `Supabase upload failed: ${upload.status} ${await upload.text()}`);
  try {
    const publicResponse = await fetch(`${base}/storage/v1/object/public/${bucketPath}/${encodedKey}`);
    assert.equal(publicResponse.status, 200);
    assert.ok((await publicResponse.arrayBuffer()).byteLength > 0);
  } finally {
    const deleted = await fetch(`${base}/storage/v1/object/${bucketPath}/${encodedKey}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${key}`, apikey: key }
    });
    assert.ok(deleted.ok, `Supabase cleanup failed: ${deleted.status} ${await deleted.text()}`);
  }
});
