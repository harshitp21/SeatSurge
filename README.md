# SeatSurge

High-concurrency flash-sale ticket booking backend built with Node.js (ESM), Express, PostgreSQL (`pg` raw SQL), Redis (`ioredis` + Lua scripts), BullMQ workers, and Nginx load balancing across 3 stateless API replicas.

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

### 3. k6 Load Tests & Verification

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

| Scenario | Command | Observed / Target Result |
| --- | --- | --- |
| 200-way parallel hold contention (Supertest + MockRedis) | `npm test` (`holdsConcurrency.test.js`) | **Verified:** 1 x `201 Created`, 199 x `409 Conflict`, 0 double-holds |
| Idempotency 10x replay (Supertest + MockRedis) | `npm test` (`checkoutIdempotency.test.js`) | **Verified:** 10 identical `202` responses, 1 booking, 1 job enqueued |
| Flash sale (5,000 requests -> 100 seats) | `k6 run loadtest/01-flash-sale.js` + `npm run verify:loadtest` | *Run locally with Docker + k6:* asserts 100 booked, 0 duplicates, 0 stuck `PENDING` |
| Read latency (cached vs `?noCache=1`) | `k6 run loadtest/02-read-latency.js` | *Run locally with Docker + k6:* records `p50` / `p95` / `p99` per mode |
| Rate limiting burst | `k6 run loadtest/03-rate-limit.js` | *Run locally with Docker + k6:* verifies `429` + `Retry-After` |
| Resilience (`docker compose stop api-2`) | `k6 run loadtest/04-resilience.js` | *Run locally with Docker + k6:* verifies `0%` failed requests via Nginx failover |
