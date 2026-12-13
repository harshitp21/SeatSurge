import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { BOOKING_STATUS, ROLES } from '../../src/config/constants.js';
import { env } from '../../src/config/env.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('Rate limiting & booking cancellation integration', () => {
  test('returns 429 with Retry-After when hold rate limit is exceeded', async () => {
    const redis = new MockRedis();
    const userId = crypto.randomUUID();
    const showId = crypto.randomUUID();
    const venueId = crypto.randomUUID();
    const seatId = crypto.randomUUID();

    const app = createApp({
      redis,
      rateLimitEnabled: true,
      rateLimits: {
        windowMs: 60000,
        globalIpMax: 100,
        holdUserMax: 2,
        holdIpMax: 50,
        bookingUserMax: 2,
        bookingIpMax: 50,
      },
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

    const token = jwt.sign({ email: 'rl@seatsurge.local', role: ROLES.USER }, env.JWT_SECRET, {
      subject: userId,
      expiresIn: '1h',
    });

    // First 2 requests are allowed (409 on second since seat is held, but not rate limited)
    const r1 = await request(app)
      .post(`/shows/${showId}/holds`)
      .set('Authorization', `Bearer ${token}`)
      .send({ seatIds: [seatId] });
    expect(r1.status).toBe(201);

    const r2 = await request(app)
      .post(`/shows/${showId}/holds`)
      .set('Authorization', `Bearer ${token}`)
      .send({ seatIds: [seatId] });
    expect(r2.status).toBe(409);

    // 3rd request exceeds per-user limit of 2 -> 429 with Retry-After header
    const r3 = await request(app)
      .post(`/shows/${showId}/holds`)
      .set('Authorization', `Bearer ${token}`)
      .send({ seatIds: [seatId] });
    expect(r3.status).toBe(429);
    expect(Number(r3.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(r3.body.error.code).toBe('RATE_LIMITED');
  });

  test('POST /bookings/:id/cancel cancels confirmed booking and frees seats', async () => {
    const redis = new MockRedis();
    const userId = crypto.randomUUID();
    const bookingId = crypto.randomUUID();
    const showId = crypto.randomUUID();
    const seatId = crypto.randomUUID();

    const bookings = new Map([
      [
        bookingId,
        {
          id: bookingId,
          userId,
          showId,
          status: BOOKING_STATUS.CONFIRMED,
          totalAmount: 15000,
        },
      ],
    ]);
    const auditLogs = [];

    const app = createApp({
      redis,
      showRepository: {
        findById: async () => ({
          id: showId,
          startsAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      },
      bookingRepository: {
        findById: async (id) => bookings.get(id) || null,
        cancelBookingTransaction: async ({ bookingId: bid, actorId, showId: sid }) => {
          const b = bookings.get(bid);
          b.status = BOOKING_STATUS.CANCELLED;
          auditLogs.push({ actorId, action: 'BOOKING_CANCELLED', entity: 'booking', entityId: bid, sid });
          return { applied: true, booking: b, releasedSeatIds: [seatId] };
        },
      },
    });

    const token = jwt.sign({ email: 'buyer@seatsurge.local', role: ROLES.USER }, env.JWT_SECRET, {
      subject: userId,
      expiresIn: '1h',
    });

    const res = await request(app)
      .post(`/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(BOOKING_STATUS.CANCELLED);
    expect(res.body.releasedSeatIds).toEqual([seatId]);
    expect(auditLogs).toHaveLength(1);
  });
});
