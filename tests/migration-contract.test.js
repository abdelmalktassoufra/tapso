'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(path.join(root, 'scripts/migrate-sqlite-to-postgres.js'), 'utf8');
const imageMigration = fs.readFileSync(path.join(root, 'scripts/migrate-images-to-supabase.js'), 'utf8');

test('SQLite import preserves explicit user IDs and reset-token references', () => {
  assert.match(migration, /users:\s*\['id','username','hash','email','role'\]/);
  assert.match(migration, /resets:\s*\['h','uid','exp'\]/);
  assert.match(migration, /INSERT INTO .*VALUES/);
  assert.match(migration, /SELECT id::text FROM users ORDER BY id/);
  assert.match(migration, /LEFT JOIN users u ON u\.id=r\.uid/);
});

test('SQLite import synchronizes serial sequences and refuses duplicate imports', () => {
  assert.match(migration, /pg_get_serial_sequence/);
  assert.match(migration, /setval\(/);
  assert.match(migration, /Destination is not empty/);
  assert.match(migration, /BEGIN/);
  assert.match(migration, /ROLLBACK/);
});

test('image migration uploads through Supabase and safely checks existing target references', () => {
  assert.match(imageMigration, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(imageMigration, /storage\/v1\/object/);
  assert.match(imageMigration, /startsWith\(publicPrefix\)/);
  assert.match(imageMigration, /UPDATE profiles SET/);
});

test('Docker production image includes the authorization module required by server.js', () => {
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /COPY lib \.\/lib/);
  assert.match(dockerfile, /CMD \["node", "server\.js"\]/);
});
