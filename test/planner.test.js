const test = require('node:test');
const assert = require('node:assert/strict');
const { flow, solve, compare, compatible } = require('../backend/planning/optimizer');
const scenario = require('../backend/planning/scenario');
const total = (xs) => xs.reduce((n, a) => n + a.meals, 0);

test('Residual arcs recover a constrained meal and minimize cost for the maximum flow', () => {
  const foods = [
      { id: 1, meals: 1 },
      { id: 2, meals: 1 },
    ],
    centres = [
      { id: 1, meals: 1 },
      { id: 2, meals: 1 },
    ];
  const arcs = [
    [0, 0, 1],
    [0, 1, 3],
    [1, 0, 2],
    [1, 1, 50],
  ].map(([i, j, cost]) => ({ food: foods[i], to: centres[j], cost }));
  for (const edges of [arcs, arcs.slice(0, 3)]) {
    const jobs = flow({ foods, centres }, edges);
    assert.equal(total(jobs), 2);
    assert.equal(
      jobs.reduce((s, j) => s + j.cost * j.meals, 0),
      5,
    );
  }
});
test('Diet, urgency, unmet demand, rejection, missing coordinates and short deadlines affect allocation', () => {
  const x = scenario(),
    f = x.foods[0],
    [a, b] = x.centres;
  x.foods = [f];
  x.centres = [a, b];
  f.meals = 50;
  a.meals = b.meals = 80;
  a.urgency = 'normal';
  b.urgency = 'critical';
  assert.equal(flow(x)[0].to.id, b.id);
  f.blocked = [b.id];
  assert.equal(flow(x)[0].to.id, a.id);
  f.blocked = [];
  b.preference = 'vegan';
  assert.equal(flow(x)[0].to.id, a.id);
  a.urgency = 'critical';
  b.preference = 'any';
  a.meals = 50;
  b.meals = 100;
  b.latitude = a.latitude;
  b.longitude = a.longitude;
  assert.equal(flow(x)[0].to.id, b.id);
  f.deadline = 2;
  assert.deepEqual(flow(x), []);
  f.deadline = 55;
  f.from.latitude = null;
  assert.deepEqual(flow(x), []);
});
test('Demo compares identical inputs, highlights the constrained dish and never writes sample data', () => {
  const sample = scenario(),
    before = structuredClone(sample);
  const { baseline, optimized } = compare(sample);
  assert.deepEqual(before, sample);
  assert.equal(baseline.metrics.meals, 250);
  assert.equal(optimized.metrics.meals, 340);
  assert.equal(optimized.metrics.unplanned, 0);
  assert.ok(optimized.routes.length > 1);
  assert.ok(optimized.routes.some((r) => r.stops.length >= 4));
  assert.equal(solve(scenario({ window: 5 })).metrics.meals, 250);
});
test('Every route respects pickup precedence, capacity, active fleet and deadlines across changing scenarios', () => {
  for (const vans of [1, 2, 3])
    for (const window of [5, 12, 55])
      for (const meals of [10, 95, 180]) {
        const x = scenario({ vans, window, meals });
        for (const p of [solve(x), solve(x, false)]) {
          assert.equal(total(p.assignments), p.metrics.meals);
          for (const f of x.foods)
            assert.ok(total(p.assignments.filter((a) => a.foodId === f.id)) <= f.meals);
          for (const c of x.centres)
            assert.ok(total(p.assignments.filter((a) => a.centreId === c.id)) <= c.meals);
          for (const r of p.routes) {
            assert.ok(r.id <= vans);
            const stock = new Map();
            for (const s of r.stops) {
              const f = x.foods.find((f) => f.id === s.foodId),
                c = x.centres.find((c) => c.id === s.centreId);
              assert.ok(compatible(f, c));
              const key = f.id + '-' + c.id;
              stock.set(key, (stock.get(key) || 0) + (s.kind === 'pickup' ? s.meals : -s.meals));
              assert.ok(stock.get(key) >= 0);
              assert.ok(s.load >= 0 && s.load <= r.capacity);
              assert.ok(s.eta <= Math.min(f.deadline, c.deadline));
            }
            assert.equal(r.stops.at(-1).load, 0);
          }
        }
      }
});
test('Vehicle failure reroutes bookings, with manual intervention for food already onboard', () => {
  const x = scenario(),
    food = x.foods[0],
    to = x.centres[0];
  x.foods = [];
  x.fixed = [{ food, to, meals: 70, deadline: 60, donation: 7, status: 'Accepted' }];
  const v = solve(x).assignments[0].vehicle;
  x.fleet[v - 1].active = false;
  assert.notEqual(solve(x).assignments[0].vehicle, v);
  x.fixed[0].vehicle = v;
  x.fixed[0].status = 'Collected';
  assert.equal(solve(x).issues[0].donation, 7);
  x.fleet[v - 1].active = true;
  assert.deepEqual(
    solve(x).routes[0].stops.map((s) => s.kind),
    ['drop'],
  );
  x.fleet.forEach((v) => (v.active = false));
  assert.equal(solve(x).metrics.meals, 0);
});
