'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const base = process.env.TEST_BASE_URL;
const profileA = process.env.TEST_CUSTOMER_A_PROFILE_ID;
const profileB = process.env.TEST_CUSTOMER_B_PROFILE_ID;
const accounts = {
  admin: [process.env.TEST_ADMIN_USERNAME, process.env.TEST_ADMIN_PASSWORD],
  staff: [process.env.TEST_STAFF_USERNAME, process.env.TEST_STAFF_PASSWORD],
  customerA: [process.env.TEST_CUSTOMER_A_USERNAME, process.env.TEST_CUSTOMER_A_PASSWORD],
  customerB: [process.env.TEST_CUSTOMER_B_USERNAME, process.env.TEST_CUSTOMER_B_PASSWORD]
};
const enabled = !!(base && profileA && profileB && Object.values(accounts).every(([u,p]) => u && p));

async function login(username, password) {
  const origin = new URL(base).origin;
  const response = await fetch(new URL('/admin/login', base), {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
    body: new URLSearchParams({ u: username, p: password })
  });
  assert.ok([302,303].includes(response.status), `login failed for ${username}: ${response.status}`);
  const setCookie = response.headers.get('set-cookie') || '';
  const cookie = setCookie.split(';')[0];
  assert.match(cookie, /^tapso\.sid=/);
  return cookie;
}
async function get(cookie, route) {
  return fetch(new URL(route, base), { headers: { cookie }, redirect: 'manual' });
}
async function post(cookie, route, data = {}) {
  return fetch(new URL(route, base), {
    method: 'POST', redirect: 'manual',
    headers: { cookie, origin: new URL(base).origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data)
  });
}

test('live Admin/Staff/Customer authorization and Customer A/B isolation', { skip: !enabled }, async () => {
  const cookies = {};
  for (const [role, [username, password]] of Object.entries(accounts)) cookies[role] = await login(username, password);

  assert.equal((await get(cookies.admin, '/admin/export.csv')).status, 200);
  for (const role of ['staff', 'customerA', 'customerB']) {
    assert.equal((await get(cookies[role], '/admin/export.csv')).status, 403, `${role} CSV must be forbidden`);
    assert.equal((await get(cookies[role], '/admin/cards')).status, 403, `${role} card administration must be forbidden`);
    assert.equal((await post(cookies[role], '/admin/cards/new')).status, 403, `${role} must not create cards`);
  }
  assert.equal((await get(cookies.customerA, `/admin/profile/${encodeURIComponent(profileA)}`)).status, 200);
  assert.equal((await get(cookies.customerA, `/admin/profile/${encodeURIComponent(profileB)}`)).status, 404);
  assert.equal((await get(cookies.customerB, `/admin/profile/${encodeURIComponent(profileA)}`)).status, 404);
  assert.equal((await get(cookies.admin, '/admin/cards')).status, 200);
  assert.equal((await get(cookies.staff, '/admin')).status, 200, 'Staff dashboard access should be retained');
});
