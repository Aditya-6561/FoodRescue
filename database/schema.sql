-- Food Waste Logistics Tracking and Redistribution System
-- SQLite Schema (Phase 3)

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS canteen (
  canteen_id INTEGER PRIMARY KEY AUTOINCREMENT,
  canteen_name TEXT NOT NULL CHECK (length(canteen_name) BETWEEN 2 AND 100),
  location TEXT NOT NULL CHECK (length(location) BETWEEN 2 AND 200),
  latitude REAL NULL CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  longitude REAL NULL CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  contact TEXT NULL CHECK (contact IS NULL OR length(contact) BETWEEN 5 AND 50),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS distribution_centre (
  centre_id INTEGER PRIMARY KEY AUTOINCREMENT,
  centre_name TEXT NOT NULL CHECK (length(centre_name) BETWEEN 2 AND 120),
  location TEXT NOT NULL CHECK (length(location) BETWEEN 2 AND 200),
  latitude REAL NULL CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  longitude REAL NULL CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  capacity INTEGER NOT NULL CHECK (capacity >= 0),
  contact TEXT NULL CHECK (contact IS NULL OR length(contact) BETWEEN 5 AND 50),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS users (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('canteen_staff', 'centre', 'collection_staff', 'admin')),
  canteen_id INTEGER NULL REFERENCES canteen(canteen_id) ON DELETE RESTRICT,
  centre_id INTEGER NULL REFERENCES distribution_centre(centre_id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS surplus_food (
  food_id INTEGER PRIMARY KEY AUTOINCREMENT,
  food_name TEXT NOT NULL CHECK (length(food_name) BETWEEN 1 AND 120),
  weight REAL NOT NULL CHECK (weight > 0),
  portion_size REAL NOT NULL CHECK (portion_size > 0),
  estimated_meals INTEGER NOT NULL CHECK (estimated_meals >= 0),
  diet TEXT NOT NULL DEFAULT 'unspecified',
  prepared_at TEXT,
  expires_at TEXT,
  canteen_id INTEGER NOT NULL REFERENCES canteen(canteen_id) ON DELETE RESTRICT,
  created_by INTEGER NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS donation (
  donation_id INTEGER PRIMARY KEY AUTOINCREMENT,
  food_id INTEGER NOT NULL REFERENCES surplus_food(food_id) ON DELETE RESTRICT,
  centre_id INTEGER NOT NULL REFERENCES distribution_centre(centre_id) ON DELETE RESTRICT,
  allocated_meals INTEGER NOT NULL DEFAULT 0 CHECK (allocated_meals >= 0),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Rejected')),
  pickup_status TEXT NOT NULL DEFAULT 'Pending' CHECK (pickup_status IN ('Pending', 'Scheduled', 'Collected', 'Completed')),
  donation_time TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  vehicle_id INTEGER REFERENCES vehicle(id),
  deliver_by TEXT,
  responded_at TEXT NULL,
  pickup_updated_at TEXT NULL,
  rejection_reason TEXT NULL CHECK (rejection_reason IS NULL OR length(rejection_reason) <= 300)
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_surplus_created_at ON surplus_food(created_at);
CREATE INDEX IF NOT EXISTS idx_surplus_canteen ON surplus_food(canteen_id);
CREATE INDEX IF NOT EXISTS idx_donation_status ON donation(status);
CREATE INDEX IF NOT EXISTS idx_donation_centre ON donation(centre_id);
CREATE INDEX IF NOT EXISTS idx_donation_food ON donation(food_id);
CREATE INDEX IF NOT EXISTS idx_donation_pickup_status ON donation(pickup_status);

-- Seed default settings
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('portion_size_kg', '0.25');

-- Seed canteens (idempotent)
INSERT OR IGNORE INTO canteen (canteen_id, canteen_name, location, latitude, longitude, contact)
VALUES
  (1, 'BMSIT Main Canteen', 'Yelahanka, Bengaluru', 13.1357, 77.5680, 'canteen@example.edu'),
  (2, 'BMSIT Hostel Canteen', 'Yelahanka, Bengaluru', 13.1362, 77.5674, 'hostelcanteen@example.edu');

-- Seed distribution centres (idempotent)
INSERT OR IGNORE INTO distribution_centre (centre_id, centre_name, location, latitude, longitude, capacity, contact)
VALUES
  (1, 'Annapurna Distribution Centre', 'Yelahanka, Bengaluru', 13.1007, 77.5963, 200, '+91-80-0000-0001'),
  (2, 'Hope Foundation Kitchen', 'Hebbal, Bengaluru', 13.0358, 77.5970, 150, '+91-80-0000-0002'),
  (3, 'Sneha Food Bank', 'Rajajinagar, Bengaluru', 12.9916, 77.5550, 120, '+91-80-0000-0003');


-- Single-instance hosted session persistence
CREATE TABLE IF NOT EXISTS web_session (
  sid TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_web_session_expiry ON web_session(expires_at);

-- Daily demand is keyed by the Bengaluru calendar day.
CREATE TABLE IF NOT EXISTS meal_request (
  centre_id INTEGER NOT NULL REFERENCES distribution_centre(centre_id),
  day TEXT NOT NULL,
  beneficiaries INTEGER NOT NULL CHECK(beneficiaries BETWEEN 0 AND 100000),
  preference TEXT NOT NULL CHECK(preference IN ('any','vegetarian','vegan','non-vegetarian')),
  urgency TEXT NOT NULL CHECK(urgency IN ('normal','high','critical')),
  deadline TEXT NOT NULL,
  PRIMARY KEY(centre_id,day)
);
CREATE TABLE IF NOT EXISTS vehicle (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 1000),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
INSERT OR IGNORE INTO vehicle(id,name,capacity) VALUES
  (1,'Van 01',200),(2,'Van 02',200),(3,'Van 03',120);
