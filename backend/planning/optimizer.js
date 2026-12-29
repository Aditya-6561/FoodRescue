'use strict';
const { computeDistanceKm } = require('../utils/matching');

// All times are minutes from a common dispatch instant. The route model uses
// straight-line distance, 30 km/h and 2 minutes to handle each stop.
const SPEED = 30,
  SERVICE = 2;
const travel = (km) => (km * 60) / SPEED;
const priority = { critical: 0, high: 1, normal: 2, standby: 3 };
const sum = (xs, fn) => xs.reduce((n, x) => n + fn(x), 0);
function compatible(food, centre) {
  return (
    !food.blocked.includes(centre.id) &&
    (centre.preference === 'any' ||
      centre.preference === food.diet ||
      (centre.preference === 'vegetarian' && food.diet === 'vegan'))
  );
}
function eligible({ foods, centres, depot }) {
  const options = [];
  for (const food of foods) {
    const first = computeDistanceKm(depot, food.from);
    if (!food.meals || first === null) continue;
    for (const to of centres) {
      if (!to.meals || !compatible(food, to)) continue;
      const km = computeDistanceKm(food.from, to);
      const deadline = Math.min(food.deadline, to.deadline);
      if (km === null || travel(first + km) + SERVICE * 2 > deadline) continue;
      // Costs are per meal. Explicit requests outrank standby capacity locally.
      const cost =
        Math.round(km * 100) +
        priority[to.urgency] * 5000 +
        Math.round(1000 / (1 + to.meals / 50)) +
        Math.min(600, Math.floor(deadline));
      options.push({ food, to, deadline, km, cost });
    }
  }
  return options;
}

// Successive shortest augmenting paths. Negative reverse arcs let the solver
// take back an earlier match to make room for a more constrained batch.
function flow(input, options = eligible(input)) {
  const { foods, centres } = input;
  const sink = foods.length + centres.length + 1;
  const graph = Array.from({ length: sink + 1 }, () => []);
  function edge(a, b, cap, cost) {
    const f = { a, b, cap, cost },
      r = { a: b, b: a, cap: 0, cost: -cost };
    f.reverse = r;
    r.reverse = f;
    graph[a].push(f);
    graph[b].push(r);
    return f;
  }
  const left = new Map(),
    right = new Map();
  foods.forEach((f, i) => {
    left.set(f.id, i + 1);
    edge(0, i + 1, f.meals, 0);
  });
  centres.forEach((c, i) => {
    const v = i + foods.length + 1;
    right.set(c.id, v);
    edge(v, sink, c.meals, 0);
  });
  const arcs = options.map((o) =>
    edge(left.get(o.food.id), right.get(o.to.id), Math.min(o.food.meals, o.to.meals), o.cost),
  );
  while (true) {
    const dist = graph.map(() => Infinity),
      prev = [],
      queued = new Set([0]),
      q = [0];
    dist[0] = 0;
    for (let i = 0; i < q.length; i++) {
      const v = q[i];
      queued.delete(v);
      for (const e of graph[v]) {
        if (e.cap <= 0 || dist[e.b] <= dist[v] + e.cost) continue;
        dist[e.b] = dist[v] + e.cost;
        prev[e.b] = e;
        if (!queued.has(e.b)) {
          q.push(e.b);
          queued.add(e.b);
        }
      }
    }
    if (!prev[sink]) break;
    let n = Infinity;
    for (let v = sink; v; v = prev[v].a) n = Math.min(n, prev[v].cap);
    for (let v = sink; v; v = prev[v].a) {
      const e = prev[v];
      e.cap -= n;
      e.reverse.cap += n;
    }
  }
  return options.map((o, i) => ({ ...o, meals: arcs[i].reverse.cap })).filter((o) => o.meals);
}
function nearest(input) {
  const options = eligible(input),
    left = new Map(input.centres.map((c) => [c.id, c.meals])),
    jobs = [];
  for (const f of input.foods) {
    let n = f.meals;
    for (const o of options
      .filter((o) => o.food === f)
      .sort((a, b) => a.km - b.km || left.get(b.to.id) - left.get(a.to.id))) {
      const meals = Math.min(n, left.get(o.to.id));
      if (meals) jobs.push({ ...o, meals });
      left.set(o.to.id, left.get(o.to.id) - meals);
      n -= meals;
      if (!n) break;
    }
  }
  return jobs;
}

// An open pickup-and-delivery VRP. Simulate the *whole* sequence after every
// insertion so a detour cannot break an existing deadline or overload the van.
function evaluate(depot, capacity, stops, initial = 0) {
  let point = depot,
    distance = 0,
    minutes = 0,
    load = initial,
    peak = initial;
  if (initial > capacity) return null;
  const timed = [];
  for (const s of stops) {
    const km = computeDistanceKm(point, s.point);
    if (km === null) return null;
    distance += km;
    minutes += travel(km) + SERVICE;
    load += s.kind === 'pickup' ? s.meals : -s.meals;
    if (load < 0 || load > capacity || minutes > s.deadline) return null;
    peak = Math.max(peak, load);
    timed.push({ ...s, eta: +minutes.toFixed(2), load });
    point = s.point;
  }
  return { distance, minutes, peak, stops: timed };
}
function insert(routes, job, optimized) {
  let best = null;
  for (const r of routes) {
    if (job.vehicle && job.vehicle !== r.id) continue;
    const n = r.stops.length;
    if (job.fixed && job.meals > r.capacity) continue;
    const meals = Math.min(job.meals, r.capacity);
    const shared = {
      meals,
      deadline: job.deadline,
      food: job.food.name,
      foodId: job.food.id,
      centreId: job.to.id,
      donation: job.donation || null,
      status: job.status || 'Proposed',
    };
    const p = { ...shared, kind: 'pickup', point: job.food.from },
      d = { ...shared, kind: 'drop', point: job.to };
    // Bound the insertion neighbourhood on long routes to keep the HTTP
    // worker responsive. Append remains available for every vehicle.
    const onBoard = job.status === 'Collected';
    const start = onBoard ? job.food.from : r.start;
    const initial = r.initial + (onBoard ? meals : 0);
    for (let i = onBoard ? 0 : optimized ? Math.max(0, n - 14) : n; i <= (onBoard ? 0 : n); i++) {
      for (let j = onBoard ? 0 : i + 1; j <= (onBoard ? n : n + 1); j++) {
        const stops = r.stops.slice();
        if (!onBoard) stops.splice(i, 0, p);
        stops.splice(j, 0, d);
        const plan = evaluate(start, r.capacity, stops, initial);
        if (!plan) continue;
        const score = optimized ? plan.distance - r.distance + 0.05 * plan.minutes : plan.minutes;
        if (!best || meals > best.meals || (meals === best.meals && score < best.score))
          best = { r, plan: { ...plan, start, initial }, score, meals };
      }
    }
  }
  if (!best) return null;
  Object.assign(best.r, best.plan);
  return { vehicle: best.r.id, meals: best.meals };
}
const order = (a, b) =>
  a.deadline - b.deadline ||
  priority[a.to.urgency] - priority[b.to.urgency] ||
  b.meals - a.meals ||
  a.km - b.km;
function solve(input, optimized = true) {
  const { depot, fleet, foods, centres, fixed = [] } = input;
  const routes = fleet
    .filter((v) => v.active)
    .map((v) => ({ ...v, start: depot, initial: 0, stops: [], minutes: 0, distance: 0, peak: 0 }));
  const assignments = [],
    issues = [];
  const proposed = optimized ? flow(input).sort(order) : nearest(input);
  const supply = sum(foods, (f) => f.meals) + sum(fixed, (j) => j.meals);
  function place(job) {
    let left = job.meals;
    while (left > 0 && assignments.length < 250) {
      const trip = insert(routes, { ...job, meals: left }, optimized);
      if (!trip) break;
      assignments.push({
        foodId: job.food.id,
        centreId: job.to.id,
        food: job.food.name,
        from: job.food.from.name,
        to: job.to.name,
        km: job.km,
        donation: job.donation || null,
        status: job.status || 'Proposed',
        deadline: job.deadline,
        ...trip,
      });
      left -= trip.meals;
    }
    return left;
  }
  // Confirmed bookings get space before any provisional offer.
  for (const job of [...fixed].sort(
    (a, b) =>
      Number(!!b.vehicle) - Number(!!a.vehicle) ||
      Number(a.status === 'Pending') - Number(b.status === 'Pending') ||
      order(a, b),
  )) {
    if (place({ ...job, fixed: true }))
      issues.push({ donation: job.donation, meals: job.meals, food: job.food.name });
  }
  let missed = false;
  for (const job of proposed) if (place(job)) missed = true;
  // Try alternate destinations with residual demand if the full flow could
  // not be packed into the available fleet by the deadlines.
  if (optimized && missed && routes.length) {
    const used = (key, id) => sum(assignments, (a) => (!a.donation && a[key] === id ? a.meals : 0));
    const remaining = new Map(foods.map((f) => [f.id, f.meals - used('foodId', f.id)]));
    const room = new Map(centres.map((c) => [c.id, c.meals - used('centreId', c.id)]));
    for (const o of eligible(input).sort((a, b) => a.cost - b.cost)) {
      const f = o.food.id,
        c = o.to.id,
        meals = Math.min(remaining.get(f), room.get(c));
      if (!meals) continue;
      const added = meals - place({ ...o, meals });
      remaining.set(f, remaining.get(f) - added);
      room.set(c, room.get(c) - added);
    }
  }
  const meals = sum(assignments, (a) => a.meals);
  const totalKm = +sum(routes, (r) => r.distance).toFixed(2);
  return {
    assignments,
    issues,
    routes: routes
      .filter((r) => r.stops.length)
      .map((r) => ({ ...r, distance: +r.distance.toFixed(2), minutes: Math.ceil(r.minutes) })),
    metrics: {
      supply,
      meals,
      unplanned: supply - meals,
      waste: supply ? +(((supply - meals) * 100) / supply).toFixed(1) : 0,
      km: totalKm,
      minutes: Math.ceil(Math.max(0, ...routes.map((r) => r.minutes))),
      vehicles: routes.filter((r) => r.stops.length).length,
    },
  };
}
function compare(input) {
  return { input, baseline: solve(input, false), optimized: solve(input) };
}
module.exports = { solve, compare, flow, nearest, compatible, evaluate, travel, SERVICE };
