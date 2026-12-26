const test = require('node:test');
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
process.env.NODE_ENV = 'production';
process.env.SESSION_SECRET = randomBytes(32).toString('hex');
process.env.FOODRESCUE_ADMIN_PASSWORD = randomBytes(18).toString('hex');
process.env.FOODRESCUE_DEMO_PASSWORD = randomBytes(18).toString('hex');
delete process.env.DEMO_ACCOUNTS;
const db = require('../database/database');
const app = require('../backend/server');

test('Hosted configuration: restricted registration, separated credentials, secure sessions and role protection', async () => {
  db.initDatabase(':memory:');
  const server = app.listen(0);
  const url = 'http://127.0.0.1:' + server.address().port;
  const request = async (path,method='GET',body,cookie='') => {
    const response = await fetch(url+path,{method,headers:{'Content-Type':'application/json','X-Forwarded-Proto':'https',cookie},body:body===undefined?undefined:JSON.stringify(body)});
    const data = await response.json();
    return {status:response.status,data,cookie:response.headers.get('set-cookie')||''};
  };
  const login=(email,password,cookie)=>request('/api/auth/login','POST',{email,password},cookie);
  try {
    assert.equal((await request('/health')).status,200);
    const options = await request('/api/auth/options');
    assert.equal(options.data.data.registration_open,false);
    assert.equal((await request('/api/auth/register','POST',{role:'admin'})).status,403);
    assert.equal((await request('/api/auth/register','POST',{role:'canteen_staff'})).status,403);
    assert.equal((await login('admin@foodwaste.local',process.env.FOODRESCUE_DEMO_PASSWORD)).status,401);
    const staff=await login('canteen@foodrescue.local',process.env.FOODRESCUE_DEMO_PASSWORD);
    assert.equal(staff.status,200);
    assert.match(staff.cookie,/Secure/i);
    assert.match(staff.cookie,/HttpOnly/i);
    assert.match(staff.cookie,/SameSite=Lax/i);
    assert.equal((await request('/api/admin/impact','GET',undefined,staff.cookie.split(';')[0])).status,403);
    const admin=await login('admin@foodwaste.local',process.env.FOODRESCUE_ADMIN_PASSWORD,staff.cookie.split(';')[0]);
    assert.equal(admin.status,200);
    assert.notEqual(admin.cookie.split(';')[0],staff.cookie.split(';')[0]);
    assert.equal((await request('/api/admin/impact','GET',undefined,admin.cookie.split(';')[0])).status,200);
    assert.equal((await request('/api/auth/me','GET',undefined,staff.cookie.split(';')[0])).status,401);
    for(let i=0;i<27;i++) await login('no-such-user@invalid.example',randomBytes(18).toString('hex'));
    assert.equal((await login('admin@foodwaste.local',process.env.FOODRESCUE_ADMIN_PASSWORD)).status,429);
  } finally {await new Promise(resolve=>server.close(resolve));db.closeDatabase();}
});
