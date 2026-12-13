# SeatSurge Load Test Results Summary

**Date:** 2026-12-14 (IST) / 2026-12-13 (UTC)  
**Environment:** All services (`postgres`, `redis`, `api-1`, `api-2`, `api-3`, `worker`, `nginx`) and `k6` ran locally in **Docker Desktop on one machine**.

## Machine & Runtime Specs

- **CPU:** AMD Ryzen 7 5800HS with Radeon Graphics (16 logical CPUs available to Docker)
- **Host RAM:** 15.4 GB
- **Docker Memory Limit:** 7.46 GiB (`8,008,667,136` bytes)
- **Docker:** `29.10.1` (`docker compose v5.8.1`)
- **k6:** `v2.4.0` (`windows/amd64`)

---

## 1. Flash-Sale Contention (`loadtest/01-flash-sale.js` + `loadtest/verify-flash-sale.js`)

Reset before each run:
```powershell
docker compose exec -T postgres psql -U seatsurge -d seatsurge -c "TRUNCATE TABLE payments, booking_seats, bookings, audit_log;"
docker compose exec -T redis redis-cli FLUSHDB
```

Commands:
```powershell
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" -e VUS=200 -e ITERATIONS=5000 loadtest/01-flash-sale.js
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" -e VUS=1000 -e ITERATIONS=5000 loadtest/01-flash-sale.js
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" -e VUS=5000 -e ITERATIONS=5000 loadtest/01-flash-sale.js
node loadtest/verify-flash-sale.js
```

| Metric | 200 VUs | 1,000 VUs | 5,000 VUs |
| --- | --- | --- | --- |
| Raw output file | [01-flash-sale-200vus.txt](01-flash-sale-200vus.txt) | [01-flash-sale-1000vus.txt](01-flash-sale-1000vus.txt) | [01-flash-sale-5000vus.txt](01-flash-sale-5000vus.txt) |
| Active test duration (excl. setup) | 9.1s (19.2s total) | 8.8s (18.9s total) | 13.9s (23.9s total) |
| Total HTTP requests | 11,103 (578.07/s) | 10,762 (570.17/s) | 7,655 (320.64/s) |
| Successful holds (`201`) | 100 | 100 | 100 |
| Hold conflicts (`409`) | 4,900 | 4,559 | 1,452 |
| Rate limited (`429`) | 0 | 0 | 0 |
| TCP `connectex` refused errors | 0 | 341 | 3,448 |
| `http_req_failed` (includes 409 + connectex) | 44.13% (4,900/11,103) | 45.53% (4,900/10,762) | 64.01% (4,900/7,655) |
| Bookings accepted (`202`) | 100 | 100 | 100 |
| Confirmed bookings in Postgres | 100 | 100 | 100 |
| Duplicate seat bookings in Postgres | **0** | **0** | **0** |
| Bookings stuck in `PENDING` | **0** | **0** | **0** |
| `http_req_duration` p50 (med) | 120.89ms | 292.4ms | 53.18ms (785.21ms on `2xx`) |
| `http_req_duration` p95 | 274.02ms | 4.55s | 2.72s (3.93s on `2xx`) |
| `http_req_duration` p99 | 504.58ms | 6.35s | 4.03s (4.13s on `2xx`) |

**Saturation observation:**
- **Highest level with zero transport saturation:** **200 VUs** (`0` TCP errors, `0` `5xx` errors, all 5,000 hold attempts reached the API cleanly).
- At **1,000 VUs** and **5,000 VUs** launched simultaneously from one Windows host against `127.0.0.1:8080`, Windows/Docker Desktop loopback TCP listen backlog refused `341` (1,000 VUs) and `3,448` (5,000 VUs) initial `GET /shows/:id/seats` connections (`connectex: No connection could be made because the target machine actively refused it`). No containers crashed, and Postgres verification still confirmed **100 booked seats, 0 duplicates, and 0 stuck `PENDING` bookings** at every level.

---

## 2. Read Latency: Cached vs. Uncached (`loadtest/02-read-latency.js`)

Command:
```powershell
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" loadtest/02-read-latency.js
```
Raw output: [02-read-latency.txt](02-read-latency.txt)

| Mode (50 VUs, 15s each) | Requests | avg | p50 (med) | p95 | p99 | max | Error Rate |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Cached (`GET /shows/:id/seats`) | 27,933 | 26.72ms | 25.34ms | 39.21ms | 61.27ms | 136.42ms | 0.00% |
| Uncached (`?noCache=1`) | 17,664 | 42.33ms | 41.3ms | 59.3ms | 81.37ms | 239.38ms | 0.00% |

Total HTTP requests across both scenarios (incl. setup): `45,599` (`1,422.79 req/s`), `0.00%` failed (`45,597/45,597` checks passed).

---

## 3. Rate Limiting (`loadtest/03-rate-limit.js`)

Command:
```powershell
docker compose exec -T redis redis-cli FLUSHDB
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" loadtest/03-rate-limit.js
```
Raw output: [03-rate-limit.txt](03-rate-limit.txt)

- **Iterations:** `35` rapid `POST /shows/:id/holds` requests from `user1@seatsurge.local` (per-user limit = `15` / 60s)
- **Allowed through rate limiter:** `15` (returned `409` because seat was already booked)
- **Rate-limited (`429`):** **`20`** (`rate_limited_429: 20`)
- **`Retry-After` header check:** **`20/20` passed (100.00%)**
- **p50 / p95 / p99 latency:** `3.49ms` / `5.48ms` / `35.81ms`

---

## 4. Resilience / Mid-Test Container Stop (`loadtest/04-resilience.js`)

Command:
```powershell
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" loadtest/04-resilience.js
# At t=15s during the 45s run:
docker stop seatsurge-api-2-1
# After completion:
docker start seatsurge-api-2-1
```
Raw output: [04-resilience.txt](04-resilience.txt)

- **VUs / Duration:** `20 VUs` for `45s`
- **Total HTTP requests:** `8,125` (`177.77 req/s`), `8,123` iterations
- **Error rate (`http_req_failed`):** **`0.00%` (`0` out of `8,125`)**
- **Checks passed:** **`100.00%` (`8,123` out of `8,123`)**
- **Latency (`p50` / `p95` / `p99` / `max`):** `5.17ms` / `8.58ms` / `13.5ms` / `3s` (the `3s` max reflects Nginx `proxy_connect_timeout 3s` + `proxy_next_upstream` retrying seamlessly onto `api-1` and `api-3` when `api-2` stopped)

