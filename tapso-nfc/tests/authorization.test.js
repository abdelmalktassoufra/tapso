'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { requireRole, canAccessProfile } = require('../lib/authorization');
const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

function invoke(role, allowed) {
  let statusCode = 200, body = '', calledNext = false;
  const req = { role };
  const res = { status(n) { statusCode = n; return this; }, send(v) { body = v; return this; } };
  requireRole(...allowed)(req, res, () => { calledNext = true; });
  return { statusCode, body, calledNext };
}

test('CSV route has an Admin-only server-side guard', () => {
  assert.match(server, /app\.get\('\/admin\/export\.csv',adminOnly,/);
  assert.deepEqual(invoke('admin', ['admin']), { statusCode: 200, body: '', calledNext: true });
  for (const role of ['staff', 'customer']) {
    const result = invoke(role, ['admin']);
    assert.equal(result.statusCode, 403, `${role} must receive 403`);
    assert.equal(result.calledNext, false);
  }
  const anonymous = invoke(undefined, ['admin']);
  assert.equal(anonymous.statusCode, 401);
  assert.equal(anonymous.calledNext, false);
});

test('all NFC card mutation endpoints remain Admin-only', () => {
  for (const route of [
    "app.post('/admin/cards/new',adminOnly",
    "app.post('/admin/cards/:code/assign',adminOnly",
    "app.post('/admin/cards/:code/replace',adminOnly"
  ]) assert.ok(server.includes(route), `missing guard: ${route}`);
  assert.match(server, /\['suspend','suspended'\],\['reactivate','active'\]\]\)app\.post\('\/admin\/cards\//);
  assert.match(server, /app\.get\('\/admin\/cards',adminOnly/);
});

test('Customer profile handlers enforce ownership and prevent customer creation', () => {
  assert.match(server, /canAccessProfile\(req\.role,p\.id,req\.profileId\)/);
  assert.match(server, /if\(isNew&&req\.role==='customer'\)/);
  assert.match(server, /b\.customer=ex\.customer;b\.active=String\(ex\.active\)/);
});

test('Customer A cannot access Customer B profile by changing a resource ID', () => {
  assert.equal(canAccessProfile('customer', 200, 100), false);
  assert.equal(canAccessProfile('customer', '100', 100), true);
  assert.equal(canAccessProfile('staff', 200, null), true);
  assert.equal(canAccessProfile('admin', 200, null), true);
});
