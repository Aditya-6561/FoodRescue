# FoodRescue — Food Waste Logistics Tracking and Redistribution System

**Live demo:** [Open FoodRescue](https://foodrescue-egc4.onrender.com/) (Render, free demo instance; first request may take a moment to wake up).

**Course:** Software Engineering and Project Management (BCS501), BMSIT&M
**Team:** Anirudh M S, Aditya Raj, Bhanu Prakash, Aditya Narayan
**Stack:** HTML/CSS/JavaScript, Node.js + Express, SQLite, Leaflet, OSRM, Trello

Based on the original collaborative [Food Waste Logistics project](https://github.com/anirudh221b/Food_waste_logistics). This repository adds the FoodRescue redesign and logistics upgrades while retaining the team attribution.

## Problem statement

Large quantities of edible surplus food are discarded by institutional canteens every day, while nearby distribution centres and shelters often lack timely information about that food. The result is avoidable food waste, missed meals for people in need, and no auditable record of where surplus food went. This project builds a web-based logistics and redistribution system that lets canteen staff report surplus food, estimates the number of meals it represents, matches the food to suitable distribution centres, and tracks the donation from request through pickup and completion.

## Objectives

1. Provide secure, role-based access for canteen staff, distribution centre staff, collection staff and administrators.
2. Capture surplus food details and estimate the number of meals using a configurable portion size.
3. Allocate surplus food across nearby distribution centres according to distance and free capacity, reserving pending quantities.
4. Create donation requests and let centres accept or reject them, offering the next suitable centre after a rejection.
5. Track pickup status from pending through scheduling, collection and completion.
6. Give administrators a single view of users, centres, donations and redistribution records.
7. Deliver a mobile-responsive interface that works on desktop and smartphone browsers.

## Scope

### In scope

- Registration and login for all four roles.
- Surplus food submission with validation, meal estimation and storage.
- Distance- and capacity-based multi-centre allocation, with pending capacity reservations.
- Preparation and consumption deadlines, expiry warnings, and blocked expired donation transitions.
- Interactive logistics map (Leaflet/OpenStreetMap) with optional OSRM road routing.
- Database-backed impact analytics and centre performance charts.
- Donation request creation, acceptance, rejection and re-matching.
- Pickup status updates.
- Administrative management of users, canteens and distribution centres.
- Donation history and redistribution records.
- Project documentation, diagrams, Trello tracking and test evidence.

### Out of scope

- Real payments, monetary donations or accounting.
- Email, SMS or push notifications. Requests appear on the centre dashboard and refresh by polling or manual refresh.
- Native mobile applications.
- Live vehicle GPS tracking or multi-vehicle route optimisation (on-demand road directions are supported).
- Multi-city or multi-tenant deployment.
- Production-grade session storage, backups, monitoring and horizontal scaling.

## Tech stack

| Layer | Technology | Purpose |
|-------|------------|---------|
| Frontend | HTML5, CSS3, vanilla JavaScript | Landing page, login/registration, role-based dashboard |
| Backend | Node.js, Express | REST API, authentication, validation, business logic |
| Database | SQLite (`better-sqlite3`) | Persistent storage for users, canteens, surplus food, centres and donations |
| Security | `bcryptjs`, `express-session` | Password hashing and session-based authentication |
| Project tracking | Trello | Task board and progress tracking |
| Diagramming | Graphviz, Draw.io | Design artefacts and editable diagram source |

## Repository structure

```
FoodRescue/
├── frontend/                # Phase 1: HTML, CSS and JavaScript
├── backend/                 # Phase 2: server.js, routes/, controllers/
├── database/                # Phase 3: database.js, schema.sql
├── diagrams/                # Phase 0: diagrams and editable sources
├── documentation/           # Phase 0: requirements, data dictionary, API contract, tests
├── README.md                # Phase 0: this file
├── test/                    # Automated integration test
├── package-lock.json        # Locked dependencies
└── package.json             # Project metadata and scripts
```

The original phase-0 diagrams and course documentation are retained as historical design material. See the FoodRescue upgrade section for the implemented changes.

## Getting started

### Prerequisites

- Node.js 20 or newer (`node --version`)
- npm 10 or newer (`npm --version`)
- SQLite is embedded through `better-sqlite3`; no separate database server is required.

### Install

```bash
git clone https://github.com/Aditya-6561/FoodRescue.git
cd FoodRescue
npm ci
```

### Run

```bash
npm start
```

The server will listen on `http://localhost:3000` by default. Open that URL in your browser. Six local demo accounts can be seeded by setting a local demo password (see below). For a hosted demo, follow the deployment instructions below. Set `PORT` to change it:

```bash
PORT=4000 npm start
```

### Development

```bash
npm run dev
```

### Phase status

| Phase | Scope | Status |
|-------|-------|--------|
| Phase 0 | Project foundation, diagrams, documentation, metadata | Complete |
| Phase 1 | Frontend pages and role-based dashboards | Implemented; redistribution API smoke test passed |
| Phase 2 | Express API, routes, controllers and validation | Implemented; redistribution API smoke test passed |
| Phase 3 | SQLite schema, persistence, integration testing and demo | Implemented; automated redistribution API test passed |

Run `npm install` before `npm start` so Express, `better-sqlite3`, `bcryptjs`, and `express-session` are installed. On first start, `backend/server.js` automatically creates `database/food_waste.db`, applies `database/schema.sql`, and seeds canteens and centres. Demo accounts are seeded only when a local demo password is provided.

## Local demo accounts

To seed demo users, choose your own local password of at least eight characters and launch the app with the environment variable `FOODRESCUE_DEMO_PASSWORD`. For PowerShell:

```powershell
$env:FOODRESCUE_DEMO_PASSWORD = Read-Host "Enter a local demo password"
npm start
```

All newly created demo accounts share this locally configured password. No password is checked into the repository. Log in at http://localhost:3000/login.html and log out before changing roles.

| Role / assignment | Email |
|---|---|
| Administrator | `admin@foodwaste.local` |
| Canteen — BMSIT Main Canteen | `canteen@foodrescue.local` |
| Centre 1 — Annapurna Distribution Centre | `centre@foodrescue.local` |
| Centre 2 — Hope Foundation Kitchen | `centre2@foodrescue.local` |
| Centre 3 — Sneha Food Bank | `centre3@foodrescue.local` |
| Collection staff | `collection@foodrescue.local` |

**Demo walkthrough:** Submit 75 kg of food with a 0.25 kg portion and a valid future declared deadline as the canteen user. On a fresh database, Annapurna receives 200 meals and Hope receives 100. Accept each allocation using the corresponding centre accounts, then use the collection staff account to mark each pickup Scheduled, Collected, and Completed. Finally, sign in as admin to see the impact dashboard.

When the local demo password is provided, accounts are inserted on startup only if their email does not already exist. They are hashed and are not overwritten on restart. Set `DEMO_ACCOUNTS=0` to skip non-administrator demo accounts; this does not remove previously seeded accounts. Hosted configuration requires a dedicated administrator secret and a different optional demo password.

## Deploy on Render (single-instance demonstration)

1. Create a **Web Service** at https://dashboard.render.com/ and connect `Aditya-6561/FoodRescue`, branch `main`.
2. Select **Node** as runtime, leave Root Directory empty, use build command `npm ci`, start command `npm start`, and health check path `/health`.
3. Add the environment variables below in Render's private environment settings. Generate independent random secrets; never add passwords to GitHub or share the admin secret publicly.

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `24.24.0` (tested locally) |
| `SESSION_SECRET` | Random string, at least 32 characters |
| `FOODRESCUE_ADMIN_PASSWORD` | Separate strong password, at least 16 characters and at most 72 bytes |
| `FOODRESCUE_DEMO_PASSWORD` | Optional strong password for the five non-admin demo accounts, distinct from the admin password, at least 16 characters and at most 72 bytes |

4. Select Singapore or the closest supported region and the Free instance for a temporary demo, or a paid instance with persistent disk for long-term storage. On a paid instance you can mount a disk at `/var/data` and set `DB_PATH=/var/data/foodrescue.sqlite`. Leave DB_PATH unset on free.
5. Deploy. Open the generated Render URL. The first start initializes SQLite with sample canteens, centres and the configured accounts. The sign-in page hides registration in hosted mode. Use the account emails in the table above with the corresponding private password.
6. Render's free filesystem is ephemeral: database records and sessions can be lost on restart or redeploy. Demo users are recreated from private environment settings on a new database. Seeded accounts are not overwritten when the environment password changes on an already initialized persistent database. Use a fresh database for a public demo; do not copy a local database with known demo credentials.

The hosted server refuses to start without a strong session secret and administrator password. Its secure HTTPS session cookies, SQLite-backed session store, session rotation, registration restriction and basic login rate limiting have automated tests. Rate limiting is per instance; this is not a hardened public multi-user production service. Keep data fictional and evaluator access private.

Run all integration tests: `npm exec -- node --test test/redistribution.test.js test/hosted.test.js` or `node --test test/redistribution.test.js test/hosted.test.js`.

## FoodRescue upgrade

- **UI:** food photography, responsive landing and sign-in pages, role workspaces and navigation.
- **Allocation:** 75 kg at 0.25 kg per meal yields 300 estimated meals. With demo centre capacities of 200 and 150, the two closest receive offers for 200 and 100 meals respectively. Offers reserve capacity until response or expiry.
- **Expiry:** the canteen enters preparation time and a declared consumption deadline. Pending requests are ordered by deadline; acceptance and advancing pickup after expiry are blocked. These are workflow controls, not a food safety certification. Existing records without deadlines remain visible as legacy records. Expired accepted offers require administrator capacity reconciliation.
- **Logistics:** the map shows seeded demo canteens and centres. Road distance and estimated drive time come from the public OSRM service on demand; allocation still uses Haversine distance, not OSRM. The map and routing depend on internet access. If routing fails, the system labels the dashed line as straight-line and offers an external directions link. The sample locations are not verified real charity partners.
- **Analytics:** delivered meal counts and proportional weight are counted only for completed allocations; the admin endpoint aggregates across all records. The seven-day chart uses UTC dates.
- The schema upgrades existing SQLite databases automatically without deleting historic records.

Run the integration test:

```bash
npm install
node --test test/redistribution.test.js
```

The test uses an isolated in-memory database, not the live database. The landing photograph is sourced from [Unsplash](https://images.unsplash.com/photo-1542838132-92c53300491e) and is bundled locally.

## API overview

The original contract is in [`documentation/api-contract.md`](documentation/api-contract.md); the current upgrade deltas are in [`documentation/foodrescue-upgrade.md`](documentation/foodrescue-upgrade.md).

| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Log in and create a session |
| POST | `/api/auth/logout` | Log out |
| GET | `/api/auth/me` | Return the current session user |
| POST | `/api/surplus` | Submit surplus food, estimate meals and create donation requests |
| GET | `/api/surplus` | List surplus food records |
| GET | `/api/canteens` | List canteens |
| POST/PUT | `/api/canteens`, `/api/canteens/:id` | Manage canteens (admin) |
| GET | `/api/centres` | List distribution centres |
| POST/PUT | `/api/centres`, `/api/centres/:id` | Add or update centres and capacity |
| GET | `/api/donations` | List donations, filterable by centre or status |
| PUT | `/api/donations/:id/respond` | Centre accepts or rejects a request |
| PUT | `/api/donations/:id/pickup` | Update pickup status |
| GET | `/api/admin/impact` | Aggregate delivery, expiry and centre analytics (admin) |
| GET | `/api/admin/users` | List users (admin) |
| PUT/DELETE | `/api/admin/users/:id` | Update or deactivate a user (admin) |

## Data model decisions

The report left several gaps open. Phase 0 resolves them as follows; the full rationale is in [`documentation/decisions.md`](documentation/decisions.md).

- **Canteens:** a small `canteen` table is added. `surplus_food.canteen_id` references it, and canteen staff can be linked to a canteen through `users.canteen_id`.
- **Distance matching:** `canteen` and `distribution_centre` store `latitude` and `longitude`. Matching ranks centres by Haversine distance. If coordinates are missing, the system falls back to matching the text location and reports that the distance is unavailable.
- **Donation status:** `Pending`, `Accepted`, `Rejected`.
- **Pickup status:** `Pending`, `Scheduled`, `Collected`, `Completed`.
- **Roles:** `canteen_staff`, `centre`, `collection_staff`, `admin`.
- **Notifications:** no email or SMS. New requests appear on the centre dashboard, which refreshes by polling or manual refresh.
- **Portion size:** stored in `app_settings` as `portion_size_kg`, default `0.25` kg (250 g per meal), and editable by an administrator.
- **Capacity:** `distribution_centre.capacity` is the number of meals the centre can currently accept. It is reduced when a donation is accepted. Pending requests reserve available capacity; accepted requests deduct their allocated quantity. A batch may be split among multiple centres; rejected quantities may be re-offered without double allocation.

## Meal estimation

The estimate is deliberately conservative:

```
estimated_meals = floor(weight_kg / portion_size_kg)
```

For example, 10 kg of food with a 0.25 kg portion size gives `floor(10 / 0.25) = 40` meals. Rounding down avoids promising more meals than the food can support. The portion size is configurable through `app_settings.portion_size_kg` and can be overridden per submission when the canteen knows the food is more or less dense.

## Roles

| Role | Main responsibilities |
|------|-----------------------|
| `canteen_staff` | Register/log in, submit surplus food, view estimated meals and the status of their donations |
| `centre` | View incoming donation requests, accept or reject, keep available capacity up to date |
| `collection_staff` | View accepted donations and update pickup status |
| `admin` | Manage users, canteens and centres; view all donations and redistribution records |

## Database conventions

- All timestamps are stored in UTC and returned as ISO 8601 strings.
- Primary keys are integer surrogate keys.
- Foreign keys are enforced with `PRAGMA foreign_keys = ON`.
- All queries use parameter placeholders; SQL is never built by string concatenation.
- Email addresses are stored in lower case and are unique.
- Deactivating a user sets `users.is_active = 0` instead of deleting the row, so donation history remains intact.

## Documentation index

| Document | Purpose |
|----------|---------|
| [`documentation/requirements.md`](documentation/requirements.md) | Functional and non-functional requirements, assumptions and constraints |
| [`documentation/data-dictionary.md`](documentation/data-dictionary.md) | Tables, columns, constraints and relationships |
| [`documentation/api-contract.md`](documentation/api-contract.md) | Endpoint contract, payloads, status codes and role access |
| [`documentation/integration-tests.md`](documentation/integration-tests.md) | Integration test cases from Table 21 |
| [`documentation/decisions.md`](documentation/decisions.md) | Phase 0 decisions on the report's open items |
| [`documentation/meeting-records.md`](documentation/meeting-records.md) | Meeting record template and contribution evidence guidance |
| [`documentation/trello-board.md`](documentation/trello-board.md) | Trello board structure, labels and workflow |
| [`documentation/trello-cards.csv`](documentation/trello-cards.csv) | Importable Trello card list |
| [`diagrams/README.md`](diagrams/README.md) | Diagram index and regeneration instructions |

The CCA report PDF is team-supplied. Place it in [`documentation/cca-report/`](documentation/cca-report/) using the filename described there.

## Team members and roles

| Member | Role |
|--------|------|
| Anirudh M S | Project lead, backend and integration |
| Aditya Raj | Frontend and UI/UX |
| Bhanu Prakash | Database, testing and quality assurance |
| Aditya Narayan | Documentation, diagrams and project tracking |

Roles are indicative; update this table if the team agrees a different allocation.

## SDG alignment

### SDG 2 — Zero Hunger

The system reduces the time between surplus food becoming available and a distribution centre learning about it. By matching food to nearby centres with capacity and tracking the donation through pickup, it helps turn edible surplus into meals for people who need them.

### SDG 12 — Responsible Consumption and Production

The system makes surplus food visible and measurable. Recording weights, estimated meals, matched centres and final status gives canteens and administrators evidence to reduce waste at source, plan portions better, and report redistribution accurately.

## Limitations and honest reporting

This is an academic project, not a production system. The automated redistribution API integration test passes; live browser rendering and external routing should be verified during the demonstration. Known limitations:

- Local development uses memory sessions; hosted mode uses SQLite session storage, so sessions survive restarts only if the database is on persistent storage.
- Notifications are dashboard-based only.
- Distance matching depends on canteens and centres having valid coordinates.
- Public administrator registration is disabled; hosted mode disables all registration. Hosted demo passwords should be shared only with authorized evaluators. This is a single-instance demo, not a production-grade multi-tenant service.
- SQLite and a single Node.js process are appropriate for the course demonstration, not for high-concurrency production use.

## License

MIT. See the repository owner for the course submission terms.

