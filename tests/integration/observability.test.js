import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { ROLES } from '../../src/config/constants.js';
import { env } from '../../src/config/env.js';
import { MetricsCollector } from '../../src/lib/metrics.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('Observability: /health, /ready, /metrics', () => {
  test('/ready checks Postgres and Redis and returns 503 when unhealthy or shutting down', async () => {
    const redis = new MockRedis();
    let pgUp = true;
    let shuttingDown = false;

    const app = createApp({
      redis,
      dbPool: {
        query: async () => {
          if (!pgUp) throw new Error('db down');
          return { rows: [{ '?column?': 1 }] };
        },
      },
      isShuttingDown: () => shuttingDown,
    });

    const readyOk = await request(app).get('/ready');
    expect(readyOk.status).toBe(200);
    expect(readyOk.body).toEqual({
      status: 'ready',
      checks: { postgres: 'up', redis: 'up' },
    });

    pgUp = false;
    const readyDown = await request(app).get('/ready');
    expect(readyDown.status).toBe(503);
    expect(readyDown.body.checks.postgres).toBe('down');

    pgUp = true;
    shuttingDown = true;
    const healthShutting = await request(app).get('/health');
    expect(healthShutting.status).toBe(503);
  });

  test('/metrics tracks requests, latency, and hold conflicts in JSON and Prometheus formats', async () => {
    const redis = new MockRedis();
    const metrics = new MetricsCollector();
    const showId = crypto.randomUUID();
    const venueId = crypto.randomUUID();
    const seatId = crypto.randomUUID();

    const app = createApp({
      redis,
      metrics,
      dbPool: { query: async () => ({ rows: [] }) },
      showRepository: {
        findById: async () => ({
          id: showId,
          venueId,
          status: 'ON_SALE',
          saleStartsAt: new Date(Date.now() - 60000).toISOString(),
        }),
      },
      venueRepository: {
        findSeatsByVenueId: async () => [
          { id: seatId, venueId, rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 15000 },
        ],
      },
      bookingRepository: {
        findConflictingBookedSeats: async () => [],
      },
    });

    const token1 = jwt.sign({ email: 'm1@seatsurge.local', role: ROLES.USER }, env.JWT_SECRET, {
      subject: crypto.randomUUID(),
      expiresIn: '1h',
    });
    const token2 = jwt.sign({ email: 'm2@seatsurge.local', role: ROLES.USER }, env.JWT_SECRET, {
      subject: crypto.randomUUID(),
      expiresIn: '1h',
    });

    await request(app).post(`/shows/${showId}/holds`).set('Authorization', `Bearer ${token1}`).send({ seatIds: [seatId] });
    await request(app).post(`/shows/${showId}/holds`).set('Authorization', `Bearer ${token2}`).send({ seatIds: [seatId] });

    const metricsJson = await request(app).get('/metrics');
    expect(metricsJson.status).toBe(200);
    expect(metricsJson.body.requestsTotal).toBeGreaterThanOrEqual(2);
    expect(metricsJson.body.holdConflictsTotal).toBe(1);
    expect(metricsJson.body.latencyMs.p50).toBeGreaterThanOrEqual(0);

    const metricsProm = await request(app).get('/metrics?format=prometheus');
    expect(metricsProm.status).toBe(200);
    expect(metricsProm.text).toContain('seatsurge_http_requests_total');
    expect(metricsProm.text).toContain('seatsurge_hold_conflicts_total 1');
  });
});
