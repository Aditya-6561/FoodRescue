const { solve, compare } = require('../backend/planning/optimizer');
const { computeDistanceKm } = require('../backend/utils/matching');
const dayAt = (now) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const minutes = (date, now) => (date ? (Date.parse(date) - now) / 60000 : 1440);
const point = (r, name) => ({ name, latitude: r.latitude, longitude: r.longitude });

function demand(db, now = Date.now()) {
  const day = dayAt(now);
  const rows = db
    .prepare(
      `SELECT c.*,r.beneficiaries,r.preference,r.urgency,r.deadline,
    COALESCE((SELECT SUM(d.allocated_meals) FROM donation d WHERE d.centre_id=c.centre_id
    AND d.status='Accepted' AND date(d.responded_at,'+330 minutes')=?),0) AS committed
    FROM distribution_centre c LEFT JOIN meal_request r ON r.centre_id=c.centre_id AND r.day=?
    ORDER BY c.centre_id`,
    )
    .all(day, day);
  return rows.map((c) => {
    const open = c.beneficiaries === null ? c.capacity : Math.max(0, c.beneficiaries - c.committed);
    return {
      ...point(c, c.centre_name),
      id: c.centre_id,
      day,
      beneficiaries: c.beneficiaries,
      capacity: c.capacity,
      committed: c.committed,
      urgency: c.urgency || 'standby',
      preference: c.preference || 'any',
      until: c.deadline,
      deadline: minutes(c.deadline, now),
      meals: Math.min(open, c.capacity),
    };
  });
}

function snapshot(db, now = Date.now(), preserve = false) {
  const fleet = db.prepare('SELECT * FROM vehicle ORDER BY id').all();
  const depot = point(db.prepare('SELECT * FROM canteen WHERE canteen_id=1').get(), 'BMSIT hub');
  const centres = demand(db, now);
  const foods = db
    .prepare(
      `SELECT s.*, c.canteen_name,c.latitude,c.longitude FROM surplus_food s
    JOIN canteen c USING(canteen_id)
    WHERE s.expires_at IS NULL OR s.expires_at>? ORDER BY s.food_id`,
    )
    .all(new Date(now).toISOString())
    .map((f) => ({
      id: f.food_id,
      name: f.food_name,
      from: point(f, f.canteen_name),
      meals: f.estimated_meals,
      diet: f.diet,
      deadline: minutes(f.expires_at, now),
      blocked: [],
    }));
  const byId = new Map(foods.map((f) => [f.id, f]));
  const fixed = [];
  for (const d of db
    .prepare(
      `SELECT d.* FROM donation d JOIN surplus_food s USING(food_id)
    WHERE (s.expires_at IS NULL OR s.expires_at>?) ORDER BY d.donation_id`,
    )
    .all(new Date(now).toISOString())) {
    const food = byId.get(d.food_id);
    if (d.status === 'Rejected') {
      food.blocked.push(d.centre_id);
      continue;
    }
    if (d.status === 'Pending' && !preserve) continue;
    food.meals = Math.max(0, food.meals - d.allocated_meals);
    if (d.pickup_status === 'Completed') continue;
    const to = centres.find((c) => c.id === d.centre_id);
    if (d.status === 'Pending') {
      to.meals = Math.max(0, to.meals - d.allocated_meals);
      food.blocked.push(to.id);
    }
    fixed.push({
      food,
      to,
      km: computeDistanceKm(food.from, to),
      deadline: Math.min(food.deadline, minutes(d.deliver_by, now)),
      donation: d.donation_id,
      meals: d.allocated_meals,
      status:
        d.status === 'Pending' ? 'Pending' : d.pickup_status === 'Pending' ? 'Accepted' : d.pickup_status,
      vehicle: d.pickup_status === 'Collected' ? d.vehicle_id : null,
    });
  }
  return { fleet, depot, centres, foods: foods.filter((f) => f.meals), fixed };
}

// Run inside the caller's transaction. An unchanged offer retains its ID.
// Replaced offers get fresh IDs so a stale Accept click can never approve a
// different quantity. Keep rejected, accepted, completed and expired history.
function replan(db, { preserve = false, now = Date.now() } = {}) {
  const input = snapshot(db, now, preserve);
  const result = solve(input);
  const ts = new Date(now).toISOString();
  const pending = db
    .prepare(
      `SELECT d.* FROM donation d JOIN surplus_food s USING(food_id)
    WHERE d.status='Pending' AND (s.expires_at IS NULL OR s.expires_at>?) ORDER BY d.donation_id`,
    )
    .all(ts);
  const remaining = new Set(pending.map((d) => d.donation_id));
  const add =
    db.prepare(`INSERT INTO donation(food_id,centre_id,allocated_meals,donation_time,vehicle_id,deliver_by)
    VALUES(?,?,?,?,?,?)`);
  const assign = db.prepare('UPDATE donation SET vehicle_id=? WHERE donation_id=? AND vehicle_id IS NOT ?');
  const offers = [];
  for (const a of result.assignments) {
    if (a.donation) {
      assign.run(a.vehicle, a.donation, a.vehicle);
      remaining.delete(a.donation);
      continue;
    }
    const to = input.centres.find((c) => c.id === a.centreId);
    const prior = pending.find(
      (d) =>
        remaining.has(d.donation_id) &&
        d.food_id === a.foodId &&
        d.centre_id === a.centreId &&
        d.allocated_meals === a.meals &&
        d.deliver_by === to.until,
    );
    const id = prior
      ? prior.donation_id
      : add.run(a.foodId, a.centreId, a.meals, ts, a.vehicle, to.until).lastInsertRowid;
    if (prior) {
      remaining.delete(id);
      assign.run(a.vehicle, id, a.vehicle);
    }
    offers.push({
      donation_id: id,
      food_id: a.foodId,
      centre_id: a.centreId,
      centre_name: a.to,
      allocated_meals: a.meals,
      distance_km: a.km,
      status: 'Pending',
      pickup_status: 'Pending',
      vehicle_id: a.vehicle,
    });
  }
  for (const issue of result.issues) {
    db.prepare("UPDATE donation SET vehicle_id=NULL WHERE donation_id=? AND pickup_status!='Collected'").run(
      issue.donation,
    );
  }
  const remove = db.prepare("DELETE FROM donation WHERE status='Pending' AND donation_id=?");
  for (const id of remaining) remove.run(id);
  return offers.sort((a, b) => a.distance_km - b.distance_km);
}
function dispatch(db, admin) {
  const now = Date.now(),
    input = snapshot(db, now);
  const accepted = { ...input, foods: [], centres: [] };
  const plan = solve(accepted);
  const overdue = db
    .prepare(
      `SELECT d.donation_id AS donation, s.food_name AS food,d.allocated_meals AS meals FROM donation d
    JOIN surplus_food s USING(food_id) WHERE d.status='Accepted' AND d.pickup_status!='Completed' AND s.expires_at<=?`,
    )
    .all(new Date(now).toISOString());
  return {
    now,
    depot: input.depot,
    fleet: input.fleet,
    plan,
    overdue,
    ...(admin ? { comparison: compare(input) } : {}),
  };
}
module.exports = { replan, snapshot, dispatch, demand, dayAt };
