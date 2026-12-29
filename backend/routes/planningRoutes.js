const router = require('express').Router();
const { getDb, DataError } = require('../../database/database');
const { demand, dayAt, dispatch, replan } = require('../../database/planning');
const { compare } = require('../planning/optimizer');
const scenario = require('../planning/scenario');
const { sendSuccess } = require('../utils/response');
const { requireAuth, requireRole } = require('../middleware/auth');

function check(valid, message) {
  if (!valid) throw new DataError(400, 'VALIDATION_ERROR', message);
}
const between = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

// This endpoint accepts only bounded scenario controls. It never queries SQLite.
router.get('/lab', (req, res) => {
  const vans = Number(req.query.vans ?? 3),
    window = Number(req.query.window ?? 22),
    meals = Number(req.query.meals ?? 100);
  check(
    between(vans, 1, 3) && between(window, 5, 90) && between(meals, 10, 200),
    'Invalid simulation inputs.',
  );
  res.set('Cache-Control', 'public, max-age=300');
  return sendSuccess(res, compare(scenario({ vans, window, meals })));
});
router.use(requireAuth);
router.get('/demand', requireRole('centre', 'admin', 'canteen_staff'), (req, res) => {
  const items = demand(getDb()).filter((c) => req.user.role !== 'centre' || c.id === req.user.centre_id);
  return sendSuccess(res, { items });
});
router.put('/demand', requireRole('centre'), (req, res) => {
  const { beneficiaries, urgency, preference, deadline } = req.body || {};
  check(
    req.user.centre_id && !Object.hasOwn(req.body || {}, 'centre_id') && between(beneficiaries, 0, 100000),
    'Provide a whole number of beneficiaries for your own centre.',
  );
  check(['normal', 'high', 'critical'].includes(urgency), 'Select an urgency.');
  check(['any', 'vegetarian', 'non-vegetarian', 'vegan'].includes(preference), 'Select a food preference.');
  const now = Date.now(),
    end = typeof deadline === 'string' ? Date.parse(deadline) : NaN;
  check(end > now && dayAt(end) === dayAt(now), 'Choose a future delivery cutoff today in Bengaluru (IST).');
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO meal_request(centre_id,day,beneficiaries,preference,urgency,deadline) VALUES(?,?,?,?,?,?)
      ON CONFLICT(centre_id,day) DO UPDATE SET beneficiaries=excluded.beneficiaries,preference=excluded.preference,
      urgency=excluded.urgency,deadline=excluded.deadline`,
    ).run(req.user.centre_id, dayAt(now), beneficiaries, preference, urgency, new Date(end).toISOString());
    replan(db, { now });
  })();
  return sendSuccess(res, { message: 'Request saved. Open offers recalculated.' });
});
const operators = requireRole('admin', 'collection_staff');
router.get('/dispatch', operators, (req, res) =>
  sendSuccess(res, dispatch(getDb(), req.user.role === 'admin')),
);
router.put('/vehicles/:id', operators, (req, res) => {
  const db = getDb(),
    id = Number(req.params.id),
    { active, capacity } = req.body || {};
  const van = db.prepare('SELECT * FROM vehicle WHERE id=?').get(id);
  if (!van) throw new DataError(404, 'NOT_FOUND', 'Vehicle not found.');
  check(typeof active === 'boolean', 'Choose vehicle availability.');
  check(
    capacity === undefined || (req.user.role === 'admin' && between(capacity, 1, 1000)),
    'Administrators can set capacities of 1–1000 meals.',
  );
  db.transaction(() => {
    db.prepare('UPDATE vehicle SET active=?,capacity=? WHERE id=?').run(
      +active,
      capacity ?? van.capacity,
      id,
    );
    replan(db);
  })();
  return sendSuccess(res, { message: 'Fleet updated. Routes and pending offers recalculated.' });
});
module.exports = router;
