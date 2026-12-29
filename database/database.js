const {replan, dispatch} = require('./planning');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const DEFAULT_DB_PATH = path.join(__dirname, 'food_waste.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

const PICKUP_ORDER = ['Pending', 'Scheduled', 'Collected', 'Completed'];

let db = null;

/**
 * Custom domain error for data-layer constraint/state violations.
 */
class DataError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

function nowIso() {
  return new Date(Date.now()).toISOString();
}

/**
 * Initialise the SQLite database connection, apply schema.sql, and seed local demonstration accounts.
 */
function initDatabase(dbPath = process.env.DB_PATH || DEFAULT_DB_PATH) {
  if (db) return db;

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');

  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schemaSql);
  // Upgrade existing SQLite databases in place, preserving historical records.
  db.transaction(() => {
    const cols = table => db.pragma('table_info(' + table + ')').map(c => c.name);
    if (!cols('surplus_food').includes('diet')) db.exec("ALTER TABLE surplus_food ADD COLUMN diet TEXT NOT NULL DEFAULT 'unspecified'");
    if (!cols('donation').includes('vehicle_id')) db.exec('ALTER TABLE donation ADD COLUMN vehicle_id INTEGER REFERENCES vehicle(id)');
    if (!cols('donation').includes('deliver_by')) db.exec('ALTER TABLE donation ADD COLUMN deliver_by TEXT');
    if (!cols('surplus_food').includes('prepared_at')) db.exec('ALTER TABLE surplus_food ADD COLUMN prepared_at TEXT');
    if (!cols('surplus_food').includes('expires_at')) db.exec('ALTER TABLE surplus_food ADD COLUMN expires_at TEXT');
    if (!cols('donation').includes('allocated_meals')) {
      db.exec('ALTER TABLE donation ADD COLUMN allocated_meals INTEGER NOT NULL DEFAULT 0 CHECK (allocated_meals >= 0)');
      db.exec('UPDATE donation SET allocated_meals = (SELECT estimated_meals FROM surplus_food WHERE food_id = donation.food_id)');
    }
  })();

  // Verify database connectivity
  db.prepare('SELECT 1 AS ok').get();

  // Hosted accounts are opt-in via private environment variables only.
  const production = process.env.NODE_ENV === 'production';
  const demoPassword = process.env.FOODRESCUE_DEMO_PASSWORD;
  const adminPassword = production ? process.env.FOODRESCUE_ADMIN_PASSWORD : (process.env.FOODRESCUE_ADMIN_PASSWORD || demoPassword);
  if (production) {
    if (!adminPassword || adminPassword.length < 16 || Buffer.byteLength(adminPassword) > 72) {
      throw new Error('Set a unique FOODRESCUE_ADMIN_PASSWORD (16–72 bytes) before deployment.');
    }
    if (demoPassword && (demoPassword.length < 16 || Buffer.byteLength(demoPassword) > 72 || demoPassword === adminPassword)) {
      throw new Error('Hosted demo password must be 16–72 bytes and different from the administrator password.');
    }
  }
  const accounts = [
    ...(adminPassword ? [{name:'System Administrator', email:'admin@foodwaste.local', role:'admin', password:adminPassword}] : []),
    ...(demoPassword && process.env.DEMO_ACCOUNTS !== '0' ? [
      {name:'Main Canteen Staff', email:'canteen@foodrescue.local', role:'canteen_staff', canteen:1},
      {name:'Annapurna Centre Staff', email:'centre@foodrescue.local', role:'centre', centre:1},
      {name:'Hope Foundation Staff', email:'centre2@foodrescue.local', role:'centre', centre:2},
      {name:'Sneha Food Bank Staff', email:'centre3@foodrescue.local', role:'centre', centre:3},
      {name:'Collection Staff', email:'collection@foodrescue.local', role:'collection_staff'},
    ].map(account => ({...account, password:demoPassword})) : []),
  ];
  const exists = db.prepare('SELECT user_id FROM users WHERE email = ?');
  const insert = db.prepare(`INSERT INTO users (name, email, password_hash, role, canteen_id, centre_id, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`);
  db.transaction(() => {
    for (const account of accounts) {
      if (exists.get(account.email)) continue;
      if (account.password.length < 8 || Buffer.byteLength(account.password) > 72) throw new Error('Account password must be 8–72 bytes.');
      const hash = bcrypt.hashSync(account.password, 10);
      const ts = nowIso();
      insert.run(account.name, account.email, hash, account.role, account.canteen ?? null, account.centre ?? null, ts, ts);
    }
  })();

  return db;
}

function getDb() {
  if (!db) {
    return initDatabase();
  }
  return db;
}

function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}

/* -------------------- Settings -------------------- */

function getSetting(key) {
  const row = getDb()
    .prepare('SELECT key, value, updated_at FROM app_settings WHERE key = ?')
    .get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  const ts = nowIso();
  getDb()
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(key, String(value), ts);
  return { key, value: String(value), updated_at: ts };
}

/* -------------------- Users -------------------- */

function sanitizeUser(row) {
  if (!row) return null;
  const { password_hash, ...safe } = row;
  return safe;
}

function findUserByEmail(email) {
  return getDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(String(email).trim().toLowerCase());
}

function findUserById(userId) {
  const row = getDb()
    .prepare(
      `SELECT user_id, name, email, role, canteen_id, centre_id, is_active, created_at, updated_at
       FROM users WHERE user_id = ?`
    )
    .get(userId);
  return row || null;
}

function createUser({ name, email, password_hash, role, canteen_id = null, centre_id = null }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const ts = nowIso();
  try {
    const info = getDb()
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, canteen_id, centre_id, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(name.trim(), normalizedEmail, password_hash, role, canteen_id, centre_id, ts, ts);
    return findUserById(info.lastInsertRowid);
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new DataError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    }
    throw err;
  }
}

function listUsers({ role, is_active, limit = 50, offset = 0 } = {}) {
  const conditions = [];
  const params = [];

  if (role) {
    conditions.push('role = ?');
    params.push(role);
  }
  if (is_active !== undefined && is_active !== null && is_active !== '') {
    conditions.push('is_active = ?');
    params.push(Number(is_active));
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const totalRow = getDb()
    .prepare(`SELECT COUNT(*) AS total FROM users ${where}`)
    .get(...params);

  const items = getDb()
    .prepare(
      `SELECT user_id, name, email, role, canteen_id, centre_id, is_active, created_at, updated_at
       FROM users ${where}
       ORDER BY user_id ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  return { items, total: totalRow.total };
}

function countActiveAdmins() {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1`)
    .get();
  return row.cnt;
}

function updateUser(userId, updates) {
  const existing = findUserById(userId);
  if (!existing) return null;

  const allowed = ['name', 'role', 'canteen_id', 'centre_id', 'is_active'];
  const sets = [];
  const params = [];

  for (const key of allowed) {
    if (updates[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(updates[key]);
    }
  }

  if (sets.length === 0) return existing;

  sets.push('updated_at = ?');
  params.push(nowIso());
  params.push(userId);

  getDb()
    .prepare(`UPDATE users SET ${sets.join(', ')} WHERE user_id = ?`)
    .run(...params);

  return findUserById(userId);
}

function withReplan(edit) {
  return (...args) => {
    const conn=getDb();
    return conn.transaction(() => {
      const result=edit(...args);
      replan(conn);
      return result;
    })();
  };
}

/* -------------------- Canteens -------------------- */

function listCanteens() {
  return getDb()
    .prepare(
      `SELECT canteen_id, canteen_name, location, latitude, longitude, contact, created_at, updated_at
       FROM canteen ORDER BY canteen_id ASC`
    )
    .all();
}

function findCanteenById(canteenId) {
  return (
    getDb()
      .prepare(
        `SELECT canteen_id, canteen_name, location, latitude, longitude, contact, created_at, updated_at
         FROM canteen WHERE canteen_id = ?`
      )
      .get(canteenId) || null
  );
}

function createCanteen({ canteen_name, location, latitude = null, longitude = null, contact = null }) {
  const ts = nowIso();
  const info = getDb()
    .prepare(
      `INSERT INTO canteen (canteen_name, location, latitude, longitude, contact, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(canteen_name.trim(), location.trim(), latitude, longitude, contact, ts, ts);
  return findCanteenById(info.lastInsertRowid);
}

function updateCanteen(canteenId, updates) {
  const existing = findCanteenById(canteenId);
  if (!existing) return null;

  const allowed = ['canteen_name', 'location', 'latitude', 'longitude', 'contact'];
  const sets = [];
  const params = [];

  for (const key of allowed) {
    if (updates[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(updates[key]);
    }
  }

  if (sets.length === 0) return existing;

  sets.push('updated_at = ?');
  params.push(nowIso());
  params.push(canteenId);

  getDb()
    .prepare(`UPDATE canteen SET ${sets.join(', ')} WHERE canteen_id = ?`)
    .run(...params);

  return findCanteenById(canteenId);
}

/* -------------------- Distribution Centres -------------------- */

function listCentres({ min_capacity } = {}) {
  const conditions = [];
  const params = [];
  if (min_capacity !== undefined && min_capacity !== null) {
    conditions.push('capacity >= ?');
    params.push(Number(min_capacity));
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return getDb()
    .prepare(
      `SELECT dc.*, MAX(0,dc.capacity-COALESCE((SELECT SUM(d.allocated_meals) FROM donation d JOIN surplus_food sf ON sf.food_id=d.food_id WHERE d.centre_id=dc.centre_id AND d.status='Pending' AND (sf.expires_at IS NULL OR sf.expires_at > ?)),0)) AS free_capacity
       FROM distribution_centre dc ${where}
       ORDER BY centre_id ASC`
    )
    .all(nowIso(), ...params);
}

function findCentreById(centreId) {
  return (
    getDb()
      .prepare(
        `SELECT centre_id, centre_name, location, latitude, longitude, capacity, contact, created_at, updated_at
         FROM distribution_centre WHERE centre_id = ?`
      )
      .get(centreId) || null
  );
}

function createCentre({ centre_name, location, latitude = null, longitude = null, capacity, contact = null }) {
  const ts = nowIso();
  const info = getDb()
    .prepare(
      `INSERT INTO distribution_centre (centre_name, location, latitude, longitude, capacity, contact, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(centre_name.trim(), location.trim(), latitude, longitude, capacity, contact, ts, ts);
  return findCentreById(info.lastInsertRowid);
}

function updateCentre(centreId, updates) {
  const existing = findCentreById(centreId);
  if (!existing) return null;

  if (updates.capacity !== undefined) {
    const reserved = getDb().prepare("SELECT COALESCE(SUM(d.allocated_meals),0) AS n FROM donation d JOIN surplus_food sf ON sf.food_id=d.food_id WHERE d.centre_id=? AND d.status='Pending' AND (sf.expires_at IS NULL OR sf.expires_at > ?)").get(centreId, nowIso()).n;
    if(updates.capacity < reserved) throw new DataError(409,'CAPACITY_RESERVED',`Capacity cannot be below the ${reserved} meals reserved for pending offers.`);
  }
  const allowed = ['centre_name', 'location', 'latitude', 'longitude', 'capacity', 'contact'];
  const sets = [];
  const params = [];

  for (const key of allowed) {
    if (updates[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(updates[key]);
    }
  }

  if (sets.length === 0) return existing;

  sets.push('updated_at = ?');
  params.push(nowIso());
  params.push(centreId);

  getDb()
    .prepare(`UPDATE distribution_centre SET ${sets.join(', ')} WHERE centre_id = ?`)
    .run(...params);

  return findCentreById(centreId);
}

/* -------------------- Surplus Food & Donations -------------------- */

function createSurplusWithDonation({food_name, diet = "unspecified", weight, portion_size, estimated_meals, canteen_id, created_by, prepared_at = null, expires_at = null}) {
  const conn = getDb();
  return conn.transaction(() => {
    const canteen = findCanteenById(canteen_id);
    if (!canteen) throw new DataError(400, 'VALIDATION_ERROR', 'Canteen not found.');
    const info = conn.prepare('INSERT INTO surplus_food (food_name,diet,weight,portion_size,estimated_meals,canteen_id,created_by,created_at,prepared_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(food_name.trim(),diet,weight,portion_size,estimated_meals,canteen_id,created_by,nowIso(),prepared_at,expires_at);
    const surplus = conn.prepare('SELECT * FROM surplus_food WHERE food_id=?').get(info.lastInsertRowid);
    const donations = replan(conn).filter(d=>d.food_id===surplus.food_id);
    const allocated_meals = donations.reduce((sum,d)=>sum+d.allocated_meals,0);
    return {surplus, donation: donations[0] || null, donations, allocated_meals, unallocated_meals: estimated_meals-allocated_meals};
  })();
}

function listSurplus({ canteen_id, from, to, limit = 50, offset = 0 } = {}) {
  const conditions = [];
  const params = [];

  if (canteen_id) {
    conditions.push('sf.canteen_id = ?');
    params.push(Number(canteen_id));
  }
  if (from) {
    conditions.push('sf.created_at >= ?');
    params.push(from);
  }
  if (to) {
    conditions.push('sf.created_at <= ?');
    params.push(to);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const totalRow = getDb()
    .prepare(`SELECT COUNT(*) AS total FROM surplus_food sf ${where}`)
    .get(...params);

  const items = getDb()
    .prepare(
      `SELECT
         sf.food_id,
         sf.food_name,
         sf.weight,
         sf.portion_size,
         sf.estimated_meals,
         sf.canteen_id,
         c.canteen_name,
         sf.created_by,
         sf.created_at, sf.prepared_at, sf.expires_at, sf.diet,
         COALESCE((SELECT SUM(d.allocated_meals) FROM donation d WHERE d.food_id=sf.food_id AND d.pickup_status='Completed'),0) AS delivered_meals,
         COALESCE((SELECT SUM(d.allocated_meals) FROM donation d WHERE d.food_id=sf.food_id AND d.status IN ('Pending','Accepted')),0) AS allocated_meals,
         (SELECT COUNT(*) FROM donation d WHERE d.food_id = sf.food_id) AS donation_count
       FROM surplus_food sf
       JOIN canteen c ON c.canteen_id = sf.canteen_id
       ${where}
       ORDER BY sf.created_at DESC, sf.food_id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  return { items, total: totalRow.total };
}

function listDonations({
  centre_id,
  canteen_id,
  status,
  pickup_status,
  from,
  to,
  limit = 50,
  offset = 0,
} = {}) {
  const conditions = [];
  const params = [];

  if (centre_id) {
    conditions.push('d.centre_id = ?');
    params.push(Number(centre_id));
  }
  if (canteen_id) {
    conditions.push('sf.canteen_id = ?');
    params.push(Number(canteen_id));
  }
  if (status) {
    conditions.push('d.status = ?');
    params.push(status);
  }
  if (pickup_status) {
    conditions.push('d.pickup_status = ?');
    params.push(pickup_status);
  }
  if (from) {
    conditions.push('d.donation_time >= ?');
    params.push(from);
  }
  if (to) {
    conditions.push('d.donation_time <= ?');
    params.push(to);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const totalRow = getDb()
    .prepare(
      `SELECT COUNT(*) AS total
       FROM donation d
       JOIN surplus_food sf ON sf.food_id = d.food_id
       ${where}`
    )
    .get(...params);

  const items = getDb()
    .prepare(
      `SELECT
         d.donation_id,
         d.food_id,
         sf.food_name,
         ROUND(sf.weight * d.allocated_meals / MAX(sf.estimated_meals,1),2) AS weight,
         d.allocated_meals AS estimated_meals, d.allocated_meals,
         sf.prepared_at, sf.expires_at, sf.diet, d.deliver_by, d.vehicle_id,
         sf.canteen_id,
         c.canteen_name,
         d.centre_id,
         dc.centre_name,
         d.status,
         d.pickup_status,
         d.donation_time,
         d.responded_at,
         d.pickup_updated_at,
         d.rejection_reason
       FROM donation d
       JOIN surplus_food sf ON sf.food_id = d.food_id
       JOIN canteen c ON c.canteen_id = sf.canteen_id
       JOIN distribution_centre dc ON dc.centre_id = d.centre_id
       ${where}
       ORDER BY CASE WHEN d.status='Pending' AND (sf.expires_at IS NULL OR sf.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')) THEN 0
          WHEN d.status='Accepted' AND d.pickup_status!='Completed' THEN 1 ELSE 2 END,
          CASE WHEN d.status='Pending' THEN MIN(COALESCE(sf.expires_at,'9999'),COALESCE(d.deliver_by,'9999')) END ASC,
          d.donation_time DESC, d.donation_id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  return { items, total: totalRow.total };
}

function findDonationById(donationId) {
  return (
    getDb()
      .prepare(
        `SELECT
           d.*,
           sf.food_name,
           sf.weight,
           sf.estimated_meals,
           sf.canteen_id
         FROM donation d
         JOIN surplus_food sf ON sf.food_id = d.food_id
         WHERE d.donation_id = ?`
      )
      .get(donationId) || null
  );
}

function respondToDonation({ donation_id, response, reason = null }) {
  const conn = getDb();
  const tx = conn.transaction(() => {
    const donation = conn
      .prepare(
        `SELECT d.*, sf.estimated_meals, sf.canteen_id, sf.expires_at
         FROM donation d
         JOIN surplus_food sf ON sf.food_id = d.food_id
         WHERE d.donation_id = ?`
      )
      .get(donation_id);

    if (!donation) {
      throw new DataError(404, 'NOT_FOUND', 'Donation not found.');
    }

    if (donation.status !== 'Pending') {
      throw new DataError(
        409,
        'INVALID_STATE',
        `Donation has already been ${donation.status.toLowerCase()}.`
      );
    }

    const ts = nowIso();

    if (response === 'accept') {
      if (donation.deliver_by && donation.deliver_by <= ts) throw new DataError(409,'REQUEST_CLOSED','The centre delivery window has closed.');
      if (donation.expires_at && donation.expires_at <= ts) throw new DataError(409,'FOOD_EXPIRED','Food is past its declared deadline and cannot be accepted.');
      const centre = conn
        .prepare('SELECT * FROM distribution_centre WHERE centre_id = ?')
        .get(donation.centre_id);

      if (!centre || centre.capacity < donation.allocated_meals) {
        throw new DataError(
          409,
          'INSUFFICIENT_CAPACITY',
          'Distribution centre no longer has enough available capacity.'
        );
      }

      conn
        .prepare('UPDATE distribution_centre SET capacity = capacity - ?, updated_at = ? WHERE centre_id = ?')
        .run(donation.allocated_meals, ts, donation.centre_id);

      conn
        .prepare(
          `UPDATE donation
           SET status = 'Accepted', pickup_status = 'Pending', responded_at = ?
           WHERE donation_id = ?`
        )
        .run(ts, donation_id);

      const updated = conn
        .prepare('SELECT donation_id, status, pickup_status, responded_at FROM donation WHERE donation_id = ?')
        .get(donation_id);

      replan(conn);
      if (!conn.prepare("SELECT vehicle_id FROM donation WHERE donation_id=?").get(donation_id)?.vehicle_id)
        throw new DataError(409,'PLAN_CHANGED','No feasible vehicle for this booking. Please refresh the queue.');
      return {
        donation: updated,
        next_donation: null,
        message: 'Donation accepted. Capacity reserved.',
      };
    }

    // Rejection path
    const cleanReason = reason ? String(reason).trim() : null;
    conn
      .prepare(
        `UPDATE donation
         SET status = 'Rejected', responded_at = ?, rejection_reason = ?
         WHERE donation_id = ?`
      )
      .run(ts, cleanReason, donation_id);

    const updated = conn
      .prepare(
        'SELECT donation_id, status, responded_at, rejection_reason FROM donation WHERE donation_id = ?'
      )
      .get(donation_id);

    // Preserve other live offers while redistributing the rejected portion.
    const nextDonations = replan(conn,{preserve:true}).filter(d=>d.food_id===donation.food_id);
    return {donation: updated, next_donation: nextDonations[0] || null, next_donations: nextDonations,
      message: nextDonations.length ? 'Rejected; remaining meals re-offered to suitable centres.' : 'Rejected; no further eligible centre currently available.'};
  });

  return tx();
}

function updatePickupStatus({ donation_id, pickup_status }) {
  const conn = getDb();
  const tx = conn.transaction(() => {
    const donation = conn
      .prepare('SELECT d.*, sf.expires_at FROM donation d JOIN surplus_food sf ON sf.food_id=d.food_id WHERE d.donation_id=?')
      .get(donation_id);

    if (!donation) {
      throw new DataError(404, 'NOT_FOUND', 'Donation not found.');
    }

    if (donation.status !== 'Accepted') {
      throw new DataError(
        409,
        'INVALID_STATE',
        'Pickup status can only be updated for accepted donations.'
      );
    }

    const currentIdx = PICKUP_ORDER.indexOf(donation.pickup_status);
    const nextIdx = PICKUP_ORDER.indexOf(pickup_status);

    if (nextIdx === -1) {
      throw new DataError(400, 'VALIDATION_ERROR', 'Invalid pickup status.');
    }

    // Same-status is accepted as a no-op
    if (nextIdx === currentIdx) {
      return {
        donation_id: donation.donation_id,
        status: donation.status,
        pickup_status: donation.pickup_status,
        pickup_updated_at: donation.pickup_updated_at,
      };
    }

    // Only allow advancing exactly one step forward
    if (nextIdx !== currentIdx + 1) {
      throw new DataError(
        409,
        'INVALID_STATE',
        `Cannot transition pickup status from ${donation.pickup_status} to ${pickup_status}.`
      );
    }

    if (donation.expires_at && donation.expires_at <= nowIso()) throw new DataError(409,'FOOD_EXPIRED','Food is past its declared deadline. Do not continue distribution; contact the administrator.');
    const ts = nowIso();
    if (donation.deliver_by && donation.deliver_by <= ts)
      throw new DataError(409,'REQUEST_CLOSED','The delivery window has closed. Contact the administrator.');
    if (pickup_status !== 'Completed') {
      replan(conn);
      if (!conn.prepare('SELECT vehicle_id FROM donation WHERE donation_id=?').get(donation_id).vehicle_id)
        throw new DataError(409,'NO_ROUTE','No feasible vehicle. Check fleet availability and delivery deadlines.');
    }
    conn
      .prepare('UPDATE donation SET pickup_status = ?, pickup_updated_at = ? WHERE donation_id = ?')
      .run(pickup_status, ts, donation_id);
    replan(conn);
    if (pickup_status === 'Collected') {
      const {plan} = dispatch(conn, false);
      const collected = conn.prepare("SELECT donation_id FROM donation WHERE vehicle_id=? AND pickup_status='Collected'")
        .all(conn.prepare('SELECT vehicle_id FROM donation WHERE donation_id=?').get(donation_id).vehicle_id);
      if (plan.issues.some(issue=>collected.some(row=>row.donation_id===issue.donation)))
        throw new DataError(409,'LOAD_CONFLICT','Finish the current delivery before collecting this load.');
    }

    return {
      donation_id: donation.donation_id,
      status: donation.status,
      pickup_status,
      pickup_updated_at: ts,
    };
  });

  return tx();
}

function impactAnalytics() {
  const conn = getDb();
  const totals = conn.prepare(`SELECT COUNT(*) AS surplus_records, COALESCE(SUM(estimated_meals),0) AS estimated_meals FROM surplus_food`).get();
  const donations = conn.prepare(`SELECT COUNT(*) AS requests,
    COALESCE(SUM(CASE WHEN d.status='Accepted' THEN 1 ELSE 0 END),0) AS accepted,
    COALESCE(SUM(CASE WHEN d.pickup_status='Completed' THEN 1 ELSE 0 END),0) AS completed,
    COALESCE(SUM(CASE WHEN d.pickup_status='Completed' THEN d.allocated_meals ELSE 0 END),0) AS delivered_meals,
    ROUND(COALESCE(SUM(CASE WHEN d.pickup_status='Completed' THEN sf.weight * d.allocated_meals / MAX(sf.estimated_meals,1) ELSE 0 END),0),2) AS rescued_kg
    FROM donation d JOIN surplus_food sf ON sf.food_id=d.food_id`).get();
  const daily = conn.prepare(`SELECT DATE(d.pickup_updated_at) AS day, SUM(d.allocated_meals) AS meals FROM donation d
    WHERE d.pickup_status='Completed' AND DATE(d.pickup_updated_at)>=DATE('now','-6 days') GROUP BY day ORDER BY day`).all();
  const centres = conn.prepare(`SELECT dc.centre_id,dc.centre_name,dc.capacity,
    COALESCE(SUM(CASE WHEN d.status='Accepted' THEN d.allocated_meals ELSE 0 END),0) AS accepted_meals,
    COALESCE(SUM(CASE WHEN d.pickup_status='Completed' THEN d.allocated_meals ELSE 0 END),0) AS delivered_meals
    FROM distribution_centre dc LEFT JOIN donation d ON d.centre_id=dc.centre_id GROUP BY dc.centre_id ORDER BY delivered_meals DESC`).all();
  const expiry = conn.prepare(`SELECT
    COUNT(CASE WHEN expires_at <= ? THEN 1 END) AS expired,
    COUNT(CASE WHEN expires_at > ? AND expires_at <= ? THEN 1 END) AS expiring_soon
    FROM surplus_food WHERE EXISTS(SELECT 1 FROM donation d WHERE d.food_id=surplus_food.food_id AND d.status IN ('Pending','Accepted') AND d.pickup_status!='Completed')`)
    .get(nowIso(),nowIso(),new Date(Date.now()+3600000).toISOString());
  return {...totals,...donations,...expiry,daily,centres};
}

module.exports = {
  DataError,
  impactAnalytics,
  initDatabase,
  getDb,
  closeDatabase,
  getSetting,
  setSetting,
  sanitizeUser,
  findUserByEmail,
  findUserById,
  createUser,
  listUsers,
  countActiveAdmins,
  updateUser,
  listCanteens,
  findCanteenById,
  createCanteen: withReplan(createCanteen),
  updateCanteen: withReplan(updateCanteen),
  listCentres,
  findCentreById,
  createCentre: withReplan(createCentre),
  updateCentre: withReplan(updateCentre),
  createSurplusWithDonation,
  listSurplus,
  listDonations,
  findDonationById,
  respondToDonation,
  updatePickupStatus,
};

