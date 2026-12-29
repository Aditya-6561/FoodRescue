const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { io: client } = require('socket.io-client');
const db = require('../database/database');
const { dayAt, demand } = require('../database/planning');
const app = require('../backend/server');

test(
  'Daily request, session-bound notifications, rebalancing, vehicle loss, stale IDs and recovery',
  { timeout: 18000 },
  async (t) => {
    const password = randomBytes(20).toString('hex');
    process.env.FOODRESCUE_DEMO_PASSWORD = password;
    const conn = db.initDatabase(':memory:');
    const { server, io } = app.createRealtimeServer();
    const sockets = [];
    t.after(async () => {
      for (const s of sockets) s.close();
      await io.close();
      db.closeDatabase();
      delete process.env.FOODRESCUE_DEMO_PASSWORD;
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    async function api(cookie, path, body, method = 'PUT') {
      const res = await fetch(url + '/api/' + path, {
        method: body ? method : 'GET',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      return { ...json, status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] };
    }
    const login = async (name) =>
      (
        await api(
          '',
          'auth/login',
          { email: name === 'admin' ? 'admin@foodwaste.local' : name + '@foodrescue.local', password },
          'POST',
        )
      ).cookie;
    const kitchen = await login('canteen'),
      centre = await login('centre'),
      driver = await login('collection'),
      admin = await login('admin');
    assert.equal((await api('', 'planning/dispatch')).status, 401);
    assert.equal((await api('', 'planning/lab?vans=4')).status, 400);
    assert.equal((await api('', 'planning/lab')).data.optimized.metrics.meals, 340);
    assert.equal(conn.prepare('SELECT COUNT(*) n FROM surplus_food').get().n, 0);
    assert.equal((await api(centre, 'planning/dispatch')).status, 403);
    assert.equal((await api(kitchen, 'planning/vehicles/1', { active: false })).status, 403);
    assert.equal((await api(driver, 'planning/vehicles/1', { active: false, capacity: 250 })).status, 400);
    const connect = (cookie) => {
      const s = client(url, {
        extraHeaders: { cookie },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      sockets.push(s);
      return s;
    };
    await once(connect(''), 'connect_error');
    const events = connect(kitchen);
    await once(events, 'connect');
    // Freeze only the app clock at noon IST, so the test also works at midnight.
    const now = Date.parse('2026-11-30T12:00:00+05:30');
    t.mock.method(Date, 'now', () => now);
    const request = {
      beneficiaries: 45,
      preference: 'vegan',
      urgency: 'critical',
      deadline: new Date(now + 7200000).toISOString(),
    };
    assert.equal((await api(kitchen, 'planning/demand', request)).status, 403);
    assert.equal((await api(centre, 'planning/demand', { ...request, centre_id: 2 })).status, 400);
    assert.equal((await api(centre, 'planning/demand', { ...request, deadline: 'invalid' })).status, 400);
    const notice = once(events, 'change');
    assert.equal((await api(centre, 'planning/demand', request)).status, 200);
    assert.deepEqual(await notice, ['demand']);
    assert.equal((await api(centre, 'planning/demand')).data.items.length, 1);
    const base = {
      food_name: 'Pulao',
      weight: 25,
      diet: 'vegetarian',
      prepared_at: new Date(now - 60000).toISOString(),
      expires_at: new Date(now + 5400000).toISOString(),
    };
    const result = await api(kitchen, 'surplus', base, 'POST');
    assert.equal(result.status, 201);
    const stale = result.data.donation.donation_id;
    assert.equal(result.data.donation.centre_id, 2);
    await api(centre, 'planning/demand', { ...request, preference: 'vegetarian' });
    const offers = () =>
      conn.prepare("SELECT * FROM donation WHERE status='Pending' ORDER BY centre_id").all();
    assert.deepEqual(
      offers().map((d) => d.allocated_meals),
      [45, 55],
    );
    assert.equal(conn.prepare('SELECT * FROM donation WHERE donation_id=?').get(stale), undefined);
    const id = offers()[0].donation_id;
    assert.equal((await api(centre, 'donations/' + id + '/respond', { response: 'accept' })).status, 200);
    assert.equal(demand(conn)[0].meals, 0);
    const fleet = async (id, active) =>
      assert.equal((await api(driver, 'planning/vehicles/' + id, { active })).status, 200);
    const get = async (cookie) => (await api(cookie, 'planning/dispatch')).data;
    const initial = await get(driver);
    assert.equal(initial.comparison, undefined);
    const first = initial.plan.routes[0].id;
    await fleet(first, false);
    const revised = await get(admin);
    assert.notEqual(revised.plan.routes[0].id, first);
    assert.equal(revised.comparison.optimized.metrics.meals, 100);
    for (const v of revised.fleet.filter((v) => v.active)) await fleet(v.id, false);
    assert.equal(offers().length, 0);
    assert.equal((await get(driver)).plan.issues[0].donation, id);
    assert.equal(
      (await api(driver, 'donations/' + id + '/pickup', { pickup_status: 'Scheduled' })).status,
      409,
    );
    await fleet(1, true);
    assert.equal(offers()[0].allocated_meals, 55);
    assert.equal(dayAt(now + 12 * 3600000), '2026-12-01');
    assert.equal(demand(conn, now + 12 * 3600000)[0].urgency, 'standby');
    assert.equal((await api(kitchen, 'auth/logout', {}, 'POST')).status, 200);
    const disconnect = once(events, 'disconnect');
    await fleet(2, true);
    await disconnect;
    assert.equal(
      offers().reduce((n, r) => n + r.allocated_meals, 0),
      55,
    );
  },
);
