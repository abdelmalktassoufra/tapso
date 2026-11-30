'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const server=fs.readFileSync(path.join(root,'server.js'),'utf8');
const sqliteMigration=fs.readFileSync(path.join(root,'scripts/migrate-sqlite-to-postgres.js'),'utf8');

test('legacy NFC and profile route patterns remain present',()=>{
  for(const route of ["'/c/:code'","'/p/:slug'","'/p/:slug/vcard'","'/go/:id'"])assert.ok(server.includes(route),`missing ${route}`);
});
test('PostgreSQL and persistent sessions are configured',()=>{
  assert.match(server,/new Pool\(/);
  assert.match(server,/connect-pg-simple/);
  assert.match(server,/tableName:'user_sessions'/);
  assert.match(server,/process\.env\.PORT/);
});
test('customer ownership and administrator-only card routes are enforced',()=>{
  assert.match(server,/canAccessProfile\(req\.role,p\.id,req\.profileId\)/);
  assert.match(server,/app\.post\('\/admin\/cards\/new',adminOnly/);
  assert.match(server,/app\.post\('\/admin\/cards\/:code\/assign',adminOnly/);
  assert.match(server,/app\.post\('\/admin\/cards\/:code\/replace',adminOnly/);
});
test('Supabase Storage is server configured and SQLite importer preserves identifiers',()=>{
  assert.match(server,/SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(server,/storage\/v1\/object/);
  assert.match(sqliteMigration,/profiles: \['id','slug'/);
  assert.match(sqliteMigration,/cards: \['code','profile_id'/);
});
