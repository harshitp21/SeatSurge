# SeatSurge

High-concurrency flash-sale ticket booking backend built with **Node.js (ESM)**, **Express**, **PostgreSQL** (`pg` raw SQL), **Redis** (`ioredis` + Lua scripts), **BullMQ** workers, **Nginx** load balancing across 3 stateless API replicas, and a minimal **React + Vite** seat-map UI.

## Key Engineering Highlights

- **Zero Double-Bookings Under Contention:** Atomic all-or-nothing Redis Lua seat locks (**5-minute TTL**) backed by a PostgreSQL `UNIQUE(show_id, seat_id)` constraint; k6 tests with **5,000 booking attempts** from **200 concurrent users** competing for **100 seats** produced **100 confirmed bookings** and **0 duplicates**.
- **TOCTOU Race Fix:** Identified and closed a check-then-lock window exposed under load testing where a lock could be acquired right as a worker committed and released; caught by the DB unique constraint and resolved with a post-lock PostgreSQL re-check (`src/services/HoldService.js`).
- **Idempotent Async Checkout & Caching:** Implemented `Idempotency-Key` checkout deduplication and an async **BullMQ** payment/email worker pipeline with exponential-backoff retries and a dead-letter queue (`payment-dlq`), while cutting seat-map p50 read latency by **~38%** (**41ms → 25ms**) via Redis cache-aside.
- **Stateless Failover Resilience:** Load-balanced **3 stateless API replicas** behind **Nginx** (Docker Compose); stopping `api-2` mid-test caused **0 failed requests out of 8,125** (`100%` checks passed).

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
   - **Redis Lua locks** absorb 99% of flash-sale contention in memory in sub-millisecond time with automatic 5-minute TTL expiry (`EX 300`) and all-or-nothing multi-seat acquisition—no long-lived database row locks (`SELECT ... FOR UPDATE`) holding connections during user checkout think time.
   - **PostgreSQL `UNIQUE(show_id, seat_id)`** on `booking_seats` serves as the final invariant safety net. Even if a Redis lock expires right as a payment worker finishes charging or Redis fails over, Postgres physically rejects any double-booking with SQLSTATE `23505`.
   - **Tradeoff:** Slight complexity coordinating two stores (locks in Redis, permanent bookings in Postgres) and invalidating `cache:show:{id}:booked_seats` on confirm/cancel.

2. **What happens if Redis goes down?**
   - **Catalog reads (`GET /events`, `GET /shows/:id`)**: `CatalogService` catches Redis read/write errors and degrades gracefully to PostgreSQL.
   - **Seat holds & checkout**: Fails closed (`500`/`503`) rather than issuing uncoordinated holds across 3 stateless API instances. Combined with `/ready` returning `503` when Redis `PING` fails, Nginx stops routing to unhealthy nodes, and Postgres `UNIQUE(show_id, seat_id)` prevents corruption of confirmed bookings.
   - **Recovery:** Redis AOF (`--appendonly yes`) preserves queue/idempotency state across restarts; any missed hold TTLs auto-expire cleanly.

3. **What changes at 100x scale?**
   - **Redis:** Move from single Redis to Redis Cluster, hash-tagging lock keys by `{showId}` (`seat_lock:{showId}:{seatId}` already shares `{showId}`) so multi-seat Lua scripts stay single-slot atomic.
   - **PostgreSQL:** Add read replicas for catalog/history queries, partition `bookings`, `booking_seats`, and `audit_log` by time or `show_id`, and put PgBouncer in front of Postgres to multiplex thousands of API/worker connections.
   - **Traffic shaping:** Enable the Virtual Waiting Room (`POST /shows/:id/queue/join`) ahead of `POST /holds`, place CDN/edge caching in front of `GET /events` and static seat layouts, and horizontally autoscale BullMQ payment workers independently from API replicas.

## Running Everything

### 1. Start the full stack (Postgres, Redis, Migrations + Seed, 3x API, Worker, Nginx)

```bash
docker compose up --build
```

Nginx exposes the load-balanced API on `http://localhost:8080`.

Seeded credentials (from `scripts/seed.js`):
- **Admin:** `admin@seatsurge.local` / `AdminPass123!`
- **Test users (1,000):** `user1@seatsurge.local` … `user1000@seatsurge.local` / `Password123!`
- **Seeded venue/show:** 10x10 = 100 seats (`VIP`, `GOLD`, `STANDARD`).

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

### 3. Minimal React + Vite Frontend

```bash
cd frontend
npm install
npm run dev       # http://localhost:5173 (proxies API requests to http://localhost:8080)
```

### 4. k6 Load Tests & Verification

```bash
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

Measured locally in Docker Desktop on one machine (AMD Ryzen 7 5800HS, 15.4 GB host RAM, 7.46 GiB Docker memory limit, Docker `29.10.1`, k6 `v2.4.0`). Full raw outputs and machine details are in [results/SUMMARY.md](results/SUMMARY.md).

| Scenario | Command / Parameters | Key Measured Results |
| --- | --- | --- |
| Flash sale (200 VUs, 5,000 iters) | `k6 run -e VUS=200 -e ITERATIONS=5000 loadtest/01-flash-sale.js` + `verify-flash-sale.js` | **11,103** reqs (578.07/s), **0** TCP errors, **100** holds (`201`), **4,900** conflicts (`409`), **0** `429`s, **100** confirmed, **0** duplicates, **0** `PENDING`; p50 `120.89ms`, p95 `274.02ms`, p99 `504.58ms` |
| Flash sale (1,000 VUs, 5,000 iters) | `k6 run -e VUS=1000 -e ITERATIONS=5000 loadtest/01-flash-sale.js` + `verify-flash-sale.js` | **10,762** reqs (570.17/s), **341** Windows loopback `connectex` refused errors, **100** holds, **4,559** `409`s, **100** confirmed, **0** duplicates, **0** `PENDING`; p50 `292.4ms`, p95 `4.55s`, p99 `6.35s` |
| Flash sale (5,000 VUs, 5,000 iters) | `k6 run -e VUS=5000 -e ITERATIONS=5000 loadtest/01-flash-sale.js` + `verify-flash-sale.js` | **7,655** reqs (320.64/s), **3,448** `connectex` refused errors on initial burst, **100** holds, **1,452** `409`s, **100** confirmed, **0** duplicates, **0** `PENDING`; overall p50 `53.18ms` (`785.21ms` on `2xx`), p95 `2.72s`, p99 `4.03s` |
| Read latency (cached vs `?noCache=1`) | `k6 run loadtest/02-read-latency.js` (50 VUs, 15s each) | **Cached:** 27,933 reqs, p50 `25.34ms`, p95 `39.21ms`, p99 `61.27ms` (0% err). **Uncached:** 17,664 reqs, p50 `41.3ms`, p95 `59.3ms`, p99 `81.37ms` (0% err) |
| Rate limit burst | `k6 run loadtest/03-rate-limit.js` (35 holds from 1 user) | **15** allowed (`409`), **20** rejected with `429` + `Retry-After` (100% check pass) |
| Resilience (`docker stop seatsurge-api-2-1` at `t=15s`) | `k6 run loadtest/04-resilience.js` (20 VUs, 45s) | **8,125** reqs (177.77/s), **0.00% failed (0/8,125)**, p50 `5.17ms`, p95 `8.58ms`, p99 `13.5ms`, max `3s` during Nginx failover |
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
