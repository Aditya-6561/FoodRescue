# FoodRescue upgrade — implementation deltas

The existing team project is preserved. This edition adds multi-centre allocation, preparation and declared expiry timestamps, a responsive food-themed UI, interactive logistics map, and analytics.

- `POST /api/surplus`: optional ISO `prepared_at` and `expires_at` must be provided together when supplied; the frontend requires both. Past deadlines are rejected. Response retains the first `donation` for compatibility and adds `donations` (all offers), `allocated_meals`, `unallocated_meals`, and `message`.
- `GET /api/donations`: each row describes an allocation. `estimated_meals` and `allocated_meals` refer to the allocation rather than the whole batch; weight is proportional. Includes timestamps `prepared_at` and `expires_at`.
- `GET /api/surplus`: includes batch-level offered meal quantity, preparation and expiry timestamps.
- `GET /api/centres`: `free_capacity` excludes active pending reservations. Accepted meals are deducted from capacity.
- `PUT /api/donations/:id/respond`: may generate multiple replacement offers in `next_donations`; expired requests cannot be accepted. Pickup progression also rejects expired batches.
- `GET /api/admin/impact`: admin-only aggregate statistics, seven-day UTC completed delivery series and centre performance.
- Schema migrations add `surplus_food.prepared_at`, `surplus_food.expires_at` and `donation.allocated_meals` to existing databases.
- Allocation is nearest-first using Haversine distance and free capacity. The OSRM road route is an on-demand visualization, not the allocation objective.
- Expired accepted offers require administrator capacity reconciliation; no GPS tracking or production-grade authentication is claimed.

Test via `node --test test/redistribution.test.js`. This uses an isolated in-memory database. The API integration test passed; full browser rendering and live route availability were not verified in the build environment. Sample locations are demonstration data; expiry timestamps are workflow controls and not food-safety certification.

Original team documentation and diagrams are retained for historical reference.
