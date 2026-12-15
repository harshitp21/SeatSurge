# SeatSurge Load Test Results Summary

**Date:** 2026-12-15 (IST) / 2026-12-14 (UTC)  
**Configuration:** Final build (`nginx/nginx.conf` failover/keepalive tuning, `src/server.js` `keepAliveTimeout=65000`, React SPA served via Nginx, normalized 7:30 pm IST primary 100-seat show `a213afff-5e48-4e01-a5e9-3f3a5f4bc460`).  
**Environment:** All services (`postgres`, `redis`, `api-1`, `api-2`, `api-3`, `worker`, `nginx`) and `k6` ran locally in **Docker Desktop on one machine**. Every benchmark was executed **3 consecutive times** with database/Redis resets between runs where required.

## Machine Specs & Load Conditions

- **CPU:** AMD Ryzen 7 5800HS with Radeon Graphics (16 logical CPUs available to Docker)
- **Host RAM:** 15.4 GB total (`~3.04 GB` free physical RAM at test start; ~23% baseline host CPU utilization with Antigravity IDE, Chrome, and Docker Desktop/WSL2 `vmmemWSL` running, no background Vite dev server or other heavy jobs)
- **Docker Memory Limit:** 7.46 GiB (`8,008,667,136` bytes)
- **Docker / k6:** Docker `29.10.1` (`docker compose v5.8.1`), k6 `v2.4.0` (`windows/amd64`)

---

## 1. Flash-Sale Contention (`loadtest/01-flash-sale.js` at 200 VUs + `verify-flash-sale.js`)

Reset before each run:
```powershell
docker compose exec -T postgres psql -U seatsurge -d seatsurge -c "TRUNCATE TABLE payments, booking_seats, bookings, audit_log;"
docker compose exec -T redis redis-cli FLUSHDB
```

Commands:
```powershell
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" -e VUS=200 -e ITERATIONS=5000 loadtest/01-flash-sale.js
node loadtest/verify-flash-sale.js
```

| Metric | Run 1 | Run 2 | Run 3 | Median |
| --- | --- | --- | --- | --- |
| Raw output | [run1](01-flash-sale-200vus-run1.txt) / [verify](01-flash-sale-200vus-run1-verify.txt) | [run2](01-flash-sale-200vus-run2.txt) / [verify](01-flash-sale-200vus-run2-verify.txt) | [run3](01-flash-sale-200vus-run3.txt) / [verify](01-flash-sale-200vus-run3-verify.txt) | — |
| Active duration (excl. 10s setup) | 9.8s (19.9s total) | 8.7s (18.8s total) | 7.3s (17.3s total) | **8.7s** (18.8s total) |
| Total HTTP requests | 11,115 (558.72/s) | 11,115 (591.92/s) | 11,115 (643.00/s) | **11,115 (591.92/s)** |
| Successful holds (`201`) | 100 | 100 | 100 | **100** |
| Hold conflicts (`409`) | 4,900 | 4,900 | 4,900 | **4,900** |
| Rate limited (`429`) | 0 | 0 | 0 | **0** |
| Bookings accepted (`202`) | 100 | 100 | 100 | **100** |
| Confirmed bookings in Postgres | 100 | 100 | 100 | **100** |
| Duplicate seat bookings | 0 | 0 | 0 | **0** |
| Bookings stuck in `PENDING` | 0 | 0 | 0 | **0** |
| `http_req_duration` p50 (med) | 132.02ms | 120.47ms | 100.29ms | **120.47ms** |
| `http_req_duration` p95 | 280.46ms | 268.46ms | 199.36ms | **268.46ms** |
| `http_req_duration` p99 | 445.79ms | 425.47ms | 229.93ms | **425.47ms** |
| `http_req_duration` max | 1.5s | 841.46ms | 614.3ms | **841.46ms** |
| `http_req_failed` (all `409` conflicts) | 44.08% (4,900/11,115) | 44.08% (4,900/11,115) | 44.08% (4,900/11,115) | **44.08%** |

---

## 2. Read Latency: Cached vs. Uncached (`loadtest/02-read-latency.js`)

Flush Redis before each run, then run:
```powershell
docker compose exec -T redis redis-cli FLUSHDB
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" loadtest/02-read-latency.js
```

| Mode / Metric (50 VUs, 15s each) | Run 1 | Run 2 | Run 3 | Median |
| --- | --- | --- | --- | --- |
| Raw output | [run1](02-read-latency-run1.txt) | [run2](02-read-latency-run2.txt) | [run3](02-read-latency-run3.txt) | — |
| Total HTTP requests (both modes) | 48,825 (1,520.51/s) | 49,915 (1,554.31/s) | 47,733 (1,485.99/s) | **48,825 (1,520.51/s)** |
| Error rate (`http_req_failed`) | 0.00% | 0.00% | 0.00% | **0.00%** |
| **Cached** avg / p50 (med) | 25.24ms / 24.44ms | 24.54ms / 23.91ms | 26.23ms / 25.54ms | **25.24ms / 24.44ms** |
| **Cached** p95 / p99 / max | 34.47ms / 43.45ms / 73.35ms | 33.54ms / 40.74ms / 61.89ms | 35.92ms / 43.12ms / 66.67ms | **34.47ms / 43.12ms / 66.67ms** |
| **Uncached** avg / p50 (med) | 38.83ms / 37.87ms | 38.35ms / 37.78ms | 38.79ms / 37.88ms | **38.79ms / 37.87ms** |
| **Uncached** p95 / p99 / max | 53.14ms / 61.26ms / 86.31ms | 51.12ms / 58.84ms / 91.57ms | 52.41ms / 65.9ms / 123.62ms | **52.41ms / 61.26ms / 91.57ms** |

---

## 3. Rate Limiting (`loadtest/03-rate-limit.js`)

Flush Redis before each run, then run:
```powershell
docker compose exec -T redis redis-cli FLUSHDB
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" loadtest/03-rate-limit.js
```

| Metric (35 `POST /holds` iters, 1 user) | Run 1 | Run 2 | Run 3 | Median |
| --- | --- | --- | --- | --- |
| Raw output | [run1](03-rate-limit-run1.txt) | [run2](03-rate-limit-run2.txt) | [run3](03-rate-limit-run3.txt) | — |
| Total HTTP requests | 51 (182.37/s) | 51 (164.25/s) | 51 (188.19/s) | **51 (182.37/s)** |
| Allowed through limiter (`409` booked) | 15 | 15 | 15 | **15** |
| Rejected (`429` `rate_limited_429`) | 20 | 20 | 20 | **20** |
| `Retry-After` header checks | 20/20 (100.00%) | 20/20 (100.00%) | 20/20 (100.00%) | **20/20 (100.00%)** |
| `http_req_duration` p50 / p95 / p99 | 3.46ms / 6.27ms / 30.6ms | 4.25ms / 6.34ms / 30.44ms | 3.52ms / 5.8ms / 29.41ms | **3.52ms / 6.27ms / 30.44ms** |

---

## 4. Resilience / Mid-Test Container Stop (`loadtest/04-resilience.js`)

Stop `seatsurge-api-2-1` at `t=15s` during each 45s run, then restart and wait for `(healthy)` + `fail_timeout=10s` expiry before the next run:
```powershell
k6 run --summary-trend-stats="avg,min,med,max,p(90),p(95),p(99)" loadtest/04-resilience.js
# At t=15s: docker stop seatsurge-api-2-1
# After completion: docker start seatsurge-api-2-1
```

| Metric (20 VUs, 45s) | Run 1 | Run 2 | Run 3 | Median |
| --- | --- | --- | --- | --- |
| Raw output | [run1](04-resilience-run1.txt) | [run2](04-resilience-run2.txt) | [run3](04-resilience-run3.txt) | — |
| Total HTTP requests | 8,479 (187.98/s) | 8,288 (183.31/s) | 8,479 (187.73/s) | **8,479 (187.73/s)** |
| Completed iterations (`served_requests`) | 8,464 | 8,273 | 8,464 | **8,464** |
| `http_req_failed` | 0.00% (0/8,479) | 0.00% (0/8,288) | 0.00% (0/8,479) | **0.00% (0 failures)** |
| `status is 200` checks passed | 8,464/8,464 (100.00%) | 8,273/8,273 (100.00%) | 8,464/8,464 (100.00%) | **100.00%** |
| `http_req_duration` avg / p50 (med) | 5.91ms / 5.31ms | 8.46ms / 5.36ms | 5.97ms / 5.33ms | **5.97ms / 5.33ms** |
| `http_req_duration` p95 / p99 | 8.44ms / 11.78ms | 8.62ms / 11.59ms | 8.48ms / 11.59ms | **8.48ms / 11.59ms** |
| `http_req_duration` max | 1s | 1s | 1s | **1s** |

---

## Notes on Earlier Baseline & Before Nginx Keepalive Fix

- **Before nginx keepalive fix:** Prior to tuning `nginx/nginx.conf` (`worker_processes 2`, `keepalive_timeout 30s`, `proxy_connect_timeout 1s`, `proxy_next_upstream_tries 3`, `proxy_next_upstream_timeout 5s`) and aligning `src/server.js` (`server.keepAliveTimeout = 65000`, `server.headersTimeout = 66000`), an intermediate `04-resilience.js` run failed **`2` out of `7,758` requests (`0.02%`)** with a **`28.58s` max latency**. Nginx error logs showed `upstream prematurely closed connection while reading response header from upstream` on `api-1` and `api-3` (Node's default `5s` `keepAliveTimeout` closing pooled sockets before Nginx's `60s` upstream idle timeout), causing workers with `api-2` already down to hit `max_fails=2` and emit `502 no live upstreams`. Those pre-fix uncommitted raw outputs were replaced when the final 3-run benchmarks above were recorded.
- **Earlier Stage 7 single-run baseline (commit `89ab700`):** Preserved in git history (`git show 89ab700:results/`). That baseline also included `1,000`-VU and `5,000`-VU `01-flash-sale.js` attempts, which were **limited by this single machine's Windows loopback connection limits** (`341` and `3,448` TCP `connectex` refused errors on the simultaneous burst) rather than database double-booking (`0` duplicates, `100` confirmed seats).
