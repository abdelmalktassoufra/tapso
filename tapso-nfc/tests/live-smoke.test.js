'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const base=process.env.TEST_BASE_URL;
test('live deployment health and admin login', {skip:!base||!process.env.TEST_ADMIN_USERNAME||!process.env.TEST_ADMIN_PASSWORD}, async()=>{
  const health=await fetch(new URL('/healthz',base));
  assert.equal(health.status,200);
  const cookie=health.headers.get('set-cookie');
  const login=await fetch(new URL('/admin/login',base));
  assert.equal(login.status,200);
  const form=new URLSearchParams({u:process.env.TEST_ADMIN_USERNAME,p:process.env.TEST_ADMIN_PASSWORD});
  const response=await fetch(new URL('/admin/login',base),{method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded',origin:new URL(base).origin},body:form});
  assert.ok([302,303].includes(response.status),`unexpected login response ${response.status}`);
  assert.ok(response.headers.get('set-cookie'),'expected session cookie');
});
