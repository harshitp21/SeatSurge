# SeatSurge 

## Demo

https://github.com/user-attachments/assets/3fc8f02a-39f0-4bcd-8c66-cf3040ab4f76

**What the video shows (1:49):**

| Time | What happens |
|---|---|
| 0:00 - 0:06 | Events list |
| 0:07 - 0:14 | Show page: seat map with 100 of 100 seats available |
| 0:30 - 0:36 | User 1 holds seats; the 5-minute countdown starts (Redis lock with TTL) |
| 0:37 - 0:54 | User 2 tries the same seats and is rejected with a conflict message |
| 0:55 - 1:03 | User 1 pays; the BullMQ worker confirms the booking asynchronously |
| 1:23 - 1:49 | My bookings page |

| Events | Seat map and hold countdown |
|---|---|
| ![Events](docs/screenshots/events.png) | ![Seat map](docs/screenshots/seat-map.png) |

| Conflict for a second user | Confirmed booking |
|---|---|
| ![Conflict](docs/screenshots/conflict.png) | ![Confirmed](docs/screenshots/confirmed.png) |

![Flash-sale verification: 100 booked, 0 duplicates](docs/screenshots/verify-results.png)



High-concurrency flash-sale ticket booking backend built with **Node.js (ESM)**, **Express**, **PostgreSQL** (`pg` raw SQL), **Redis** (`ioredis` + Lua scripts), **BullMQ** workers, **Nginx** load balancing across 3 stateless API replicas, and a minimal **React + Vite** seat-map UI.

## Key Engineering Highlights

- **Zero Double-Bookings Under Contention:** Atomic all-or-nothing Redis Lua seat locks (**5-minute TTL**) backed by a PostgreSQL `UNIQUE(show_id, seat_id)` constraint; k6 tests with **5,000 booking attempts** from **200 concurrent users** competing for **100 seats** produced **100 confirmed bookings** and **0 duplicates**.
- **TOCTOU Race Fix:** Identified and closed a check-then-lock window exposed under load testing where a lock could be acquired right as a worker committed and released; caught by the DB unique constraint and resolved with a post-lock PostgreSQL re-check (`src/services/HoldService.js`).
- **Idempotent Async Checkout & Caching:** Implemented `Idempotency-Key` checkout deduplication and an async **BullMQ** payment/email worker pipeline with exponential-backoff retries and a dead-letter queue (`payment-dlq`), while cutting seat-map p50 read latency by **~35%** (**37.87ms → 24.44ms** median across 3 runs) via Redis cache-aside.
- **Stateless Failover Resilience:** Load-balanced **3 stateless API replicas** behind **Nginx** (Docker Compose); stopping `api-2` mid-test produced **0 failed requests in each of 3 runs** (median **8,479 requests**, **100%** checks passed).
- **Nginx/Node Keepalive Timeout Alignment:** Observed a pre-fix regression during testing where Node's default `5s` `keepAliveTimeout` closed idle pooled sockets before Nginx's `60s` upstream idle timeout, causing `upstream prematurely closed connection` and `502`s during replica failover; resolved by setting `keepalive_timeout 30s` in `nginx/nginx.conf`, Node `keepAliveTimeout = 65000` (`headersTimeout = 66000`) in `src/server.js`, and bounding `proxy_next_upstream` retries (`proxy_next_upstream_tries 3`, `proxy_next_upstream_timeout 5s`, `proxy_connect_timeout 1s`).

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **API & Workers** | Node.js 20+ (ESM), Express, BullMQ, Zod, Pino |
| **Database** | PostgreSQL (`pg` raw SQL + `UNIQUE(show_id, seat_id)`) |
| **Cache, Locks & Queue** | Redis (`ioredis` + Lua scripts for holds & sliding-window rate limits) |
| **Load Balancing & Containers** | Nginx (round-robin + `proxy_next_upstream`), Docker Compose |
| **Frontend (Minimal UI)** | React, Vite |
| **Testing & Load Verification** | Jest, Supertest, k6 (`v2.4.0`) |

## Architecture

```mermaid
flowchart LR
    Client["Client / k6 / React UI"] --> Nginx["Nginx (Round-Robin + Failover)"]
    Nginx --> API1["API Instance 1 (Stateless)"]
    Nginx --> API2["API Instance 2 (Stateless)"]
    Nginx --> API3["API Instance 3 (Stateless)"]

    API1 --> Redis["Redis (Locks, Cache, Rate Limits, Queue, Waiting Room)"]
    API2 --> Redis
    API3 --> Redis

    API1 --> Postgres["PostgreSQL (Source of Truth + UNIQUE(show_id, seat_id))"]
    API2 --> Postgres
    API3 --> Postgres

    Redis --> BullMQ["BullMQ Queues (payment-queue, payment-dlq, email-queue)"]
    BullMQ --> Worker["Worker Process (Payment + Email)"]
    Worker --> Postgres
    Worker --> Redis
```

## Booking Flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant API as API Instance
    participant Redis as Redis (Lua + Cache)
    participant Queue as BullMQ (payment-queue)
    participant Worker as Payment Worker
    participant PG as PostgreSQL

    User->>API: POST /shows/:id/holds { seatIds }
    API->>PG: Check booking_seats for permanent conflicts
    API->>Redis: EVAL acquire_hold.lua (NX EX 300 all-or-nothing)
    alt Any seat already locked
        Redis-->>API: [0, unavailableSeatIds]
        API-->>User: 409 Conflict
    else All seats locked
        Redis-->>API: [1, []]
        API-->>User: 201 Created { holdId, expiresAt }
    end

    User->>API: POST /bookings { holdId } (Header: Idempotency-Key)
    API->>Redis: SET idem:{userId}:{key} PROCESSING NX EX 86400
    API->>Redis: GET hold:{holdId} (verify ownership)
    API->>PG: INSERT bookings (status=PENDING, idempotency_key)
    API->>Queue: Enqueue payment job (jobId = bookingId)
    API->>Redis: Save HTTP 202 response under idem:{userId}:{key}
    API-->>User: 202 Accepted { bookingId, status: PENDING }

    Queue->>Worker: Deliver payment job (max 3 attempts, exp backoff)
    Worker->>Worker: MockPaymentStrategy.charge()
    Worker->>PG: TX: lock booking -> INSERT booking_seats -> UPDATE CONFIRMED -> UPSERT payment
    Worker->>Redis: EVAL release_hold.lua + DEL cache:show:{id}:booked_seats
    Worker->>Queue: Enqueue confirmation email job (email-queue)

    User->>API: GET /bookings/:id
    API-->>User: 200 OK { status: CONFIRMED, seats, payment }
```

## Design Decisions and Tradeoffs

1. **Why Redis Lua locks + PostgreSQL `UNIQUE(show_id, seat_id)`?**
   - **Redis Lua locks** handle flash-sale contention in memory with automatic 5-minute TTL expiry (`EX 300`) and all-or-nothing multi-seat acquisition—no long-lived database row locks (`SELECT ... FOR UPDATE`) holding connections during user checkout think time.
   - **PostgreSQL `UNIQUE(show_id, seat_id)`** on `booking_seats` serves as the final invariant safety net. Even if a Redis lock expires right as a payment worker finishes charging or Redis fails over, Postgres physically rejects any double-booking with SQLSTATE `23505`.
   - **Tradeoff:** Slight complexity coordinating two stores (locks in Redis, permanent bookings in Postgres) and invalidating `cache:show:{id}:booked_seats` on confirm/cancel.

2. **What happens if Redis goes down?**
   - **Catalog reads (`GET /events`, `GET /events/:id`, `GET /shows/:id`)**: `CatalogService` catches Redis cache read/write errors and degrades gracefully to PostgreSQL (note: `GET /shows/:id/seats` still queries Redis `MGET` for live hold locks).
   - **Seat holds & checkout**: Fails closed (`500`/`503`) rather than issuing uncoordinated holds across 3 stateless API instances. Nginx OSS uses passive failure detection (`max_fails=2 fail_timeout=10s` and `proxy_next_upstream` on `error timeout http_502 http_503 http_504`) to route around failing upstreams, while `/ready` returns `503` when Postgres or Redis checks fail so Docker Compose healthchecks (and external orchestrators) mark the container unhealthy. PostgreSQL `UNIQUE(show_id, seat_id)` prevents corruption of confirmed bookings.
   - **Recovery:** Redis AOF (`--appendonly yes` in `docker-compose.yml`) preserves queue/idempotency state across restarts; any missed hold TTLs auto-expire cleanly.
   - **Verified manually** by running `docker compose stop redis`: seat holds return an error, catalog pages (events) still load from PostgreSQL, and `/ready` returns `503`.

3. **What changes at 100x scale?**
   - **Redis:** Move from single Redis to Redis Cluster; lock keys currently use `seat_lock:<showId>:<seatId>` without braces, so lock keys would need a hash tag such as `seat_lock:{showId}:...` (literal braces around `showId`) to keep multi-seat Lua scripts on one hash slot.
   - **PostgreSQL:** Add read replicas for catalog/history queries, partition `bookings`, `booking_seats`, and `audit_log` by time or `show_id`, and put PgBouncer in front of Postgres to multiplex thousands of API/worker connections.
   - **Traffic shaping:** Enable the Virtual Waiting Room (`POST /shows/:id/queue/join`) ahead of `POST /holds`, place CDN/edge caching in front of `GET /events` and static seat layouts, and horizontally autoscale BullMQ payment workers independently from API replicas.

## Running Everything

### 1. Start the full stack (Postgres, Redis, Migrations + Seed, 3x API, Worker, Frontend + Nginx)

```bash
docker compose up --build
```

Once healthy, open the web app at **`http://localhost:8080`** (Nginx serves the built React frontend and load-balances API requests across `api-1`, `api-2`, and `api-3`).

Demo login credentials (from `scripts/seed.js`; Docker Compose passwords and demo logins are for local demo use only):
- **Standard user:** `user1@seatsurge.local` / `Password123!` (1,000 test accounts `user1`–`user1000` seeded)
- **Admin:** `admin@seatsurge.local` / `AdminPass123!`
- **Seeded catalog:** 7 realistic events across 4 venues in New Delhi, Mumbai, Pune, and Bengaluru (including *Aarav Mehta Quartet: Monsoon Sessions* at *Prithvi Courtyard Hall* with 10x10 = 100 seats for flash-sale load tests).

### 2. Local development & tests (without Docker)

```bash
npm install
cp .env.example .env
npm run migrate
npm run seed
npm run dev       # API server
npm run worker    # BullMQ worker process
npm test          # Jest unit + integration + concurrency + idempotency suite
```

### 3. Frontend Dev Server (optional, hot reload)

*(When running `docker compose up --build`, the built frontend is already served at `http://localhost:8080`. Use this only for local Vite hot-reload development.)*

```bash
cd frontend
npm install
npm run dev       # http://localhost:5173 (proxies API requests to http://localhost:8080)
```

### 4. k6 Load Tests & Verification

By default, all four k6 scripts and `verify-flash-sale.js` auto-discover the 100-seat show (`Prithvi Courtyard Hall`). You can also target any show explicitly with `SHOW_ID` — `npm run seed` prints `primary100SeatShowId` in its completion log line.

```bash
# Optional: target a specific show UUID instead of auto-detecting the 100-seat show
# k6 run -e SHOW_ID=<uuid> loadtest/01-flash-sale.js
# SHOW_ID=<uuid> npm run verify:loadtest

# 1. Flash sale: 5,000 iterations competing for 100 seats
k6 run loadtest/01-flash-sale.js
npm run verify:loadtest

# 2. Read latency: cached vs uncached seat map
k6 run loadtest/02-read-latency.js

# 3. Rate limit verification (429 + Retry-After)
k6 run loadtest/03-rate-limit.js

# 4. Resilience: stop api-2 mid-test (`docker compose stop api-2`)
k6 run loadtest/04-resilience.js
```

## Load Test & Verification Results

Measured locally in Docker Desktop on one machine (AMD Ryzen 7 5800HS, 15.4 GB host RAM / ~3.04 GB free at test start, 7.46 GiB Docker memory limit, ~23% baseline CPU with IDE/browser/Docker running and no extra heavy jobs; Docker `29.10.1`, k6 `v2.4.0`). Each suite was run **3 times** against the final build; medians across the 3 runs are shown below (all individual run numbers and raw outputs are in [results/SUMMARY.md](results/SUMMARY.md)).

| Scenario | Command / Parameters | Median Measured Results (3 runs) |
| --- | --- | --- |
| Flash sale (200 VUs, 5,000 iters) | `k6 run -e VUS=200 -e ITERATIONS=5000 loadtest/01-flash-sale.js` + `verify-flash-sale.js` | **11,115** reqs (`591.92/s`), **100** holds (`201`), **4,900** conflicts (`409`), **0** `429`s, **100** confirmed, **0** duplicates, **0** `PENDING`; p50 `120.47ms`, p95 `268.46ms`, p99 `425.47ms`, max `841.46ms` |
| Read latency (cached vs `?noCache=1`) | `k6 run loadtest/02-read-latency.js` (50 VUs, 15s each) | **48,825** total reqs (`1,520.51/s`, `0.00%` err). **Cached:** p50 `24.44ms`, p95 `34.47ms`, p99 `43.12ms`. **Uncached:** p50 `37.87ms`, p95 `52.41ms`, p99 `61.26ms` |
| Rate limit burst | `k6 run loadtest/03-rate-limit.js` (35 holds from 1 user) | **15** allowed (`409`), **20** rejected with `429` + `Retry-After` (`20/20` checks), p50 `3.52ms`, p95 `6.27ms` |
| Resilience (`docker stop seatsurge-api-2-1` at `t=15s`) | `k6 run loadtest/04-resilience.js` (20 VUs, 45s) | **8,479** reqs (`187.73/s`), **0.00% failed (0/8,479)**, `100.00%` `200 OK`, p50 `5.33ms`, p95 `8.48ms`, p99 `11.59ms`, max `1s` |
| Jest + Supertest suite | `npm test` | **15/15** suites, **28/28** tests passed |

## API Endpoints

| Area | Endpoints |
| :--- | :--- |
| **Health & Metrics** | `GET /health`, `GET /ready`, `GET /metrics` (`?format=prometheus`) |
| **Auth** | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` |
| **Catalog** | `GET /events`, `GET /events/:id`, `GET /shows/:id`, `GET /shows/:id/seats` (`?noCache=1` bypass) |
| **Holds & Waiting Room** | `POST /shows/:id/holds`, `DELETE /holds/:holdId`, `POST /shows/:id/queue/join`, `GET /shows/:id/queue/status` |
| **Bookings** | `POST /bookings` (`Idempotency-Key`), `GET /bookings`, `GET /bookings/:id`, `POST /bookings/:id/cancel` |
| **Admin** | `POST /admin/venues`, `GET /admin/venues`, `GET /admin/venues/:id`, `POST /admin/events`, `POST /admin/shows`, `POST /admin/shows/:id/waiting-room` |

## Folder Structure

```text
SeatSurge/
├── src/
│   ├── app.js / server.js      # Express composition root & graceful shutdown
│   ├── config/                 # Env validation & booking constants
│   ├── controllers/            # Auth, Admin, Catalog, Hold, Booking, WaitingRoom
│   ├── db/migrate.js           # SQL migration runner
│   ├── events/                 # Domain event bus & booking listeners
│   ├── lib/                    # pg pool, ioredis, Lua scripts, BullMQ queues, metrics
│   ├── middleware/             # JWT auth, idempotency, rateLimit, Zod validation, errors
│   ├── repositories/           # Raw SQL pg repositories
│   ├── routes/                 # Express routers
│   ├── services/               # HoldService, BookingService, CatalogService, PaymentService, WaitingRoomService
│   ├── strategies/             # PaymentStrategy & MockPaymentStrategy
│   └── workers/                # BullMQ paymentWorker & emailWorker
├── migrations/001_init.sql     # Relational schema + UNIQUE(show_id, seat_id)
├── nginx/nginx.conf            # Upstream load balancing across 3 API replicas
├── frontend/                   # Minimal React + Vite seat map & booking UI
├── loadtest/                   # k6 scenarios (01-flash-sale .. 04-resilience) + verify-flash-sale.js
├── results/                    # Raw k6 outputs & SUMMARY.md
├── tests/                      # 15 Jest unit & integration test suites
├── docker-compose.yml          # Postgres, Redis, migrate/seed, 3x API, worker, Nginx
└── .env.example
```
