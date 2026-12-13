import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { BOOKING_STATUS, ROLES } from '../../src/config/constants.js';
import { env } from '../../src/config/env.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('Checkout idempotency & booking endpoints integration', () => {
  test('sending the same Idempotency-Key 10 times creates exactly 1 booking and returns identical responses', async () => {
    const redis = new MockRedis();
    const userId = crypto.randomUUID();
    const otherUserId = crypto.randomUUID();
    const showId = crypto.randomUUID();
    const venueId = crypto.randomUUID();
    const seatId = crypto.randomUUID();

    const createdBookings = [];
    const queuedJobs = [];

    const app = createApp({
      redis,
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
        findByUserAndIdempotencyKey: async (uid, key) =>
          createdBookings.find((b) => b.userId === uid && b.idempotencyKey === key) || null,
        createPending: async ({ userId: uid, showId: sid, totalAmount, idempotencyKey }) => {
          const booking = {
            id: crypto.randomUUID(),
            userId: uid,
            showId: sid,
            status: BOOKING_STATUS.PENDING,
            totalAmount,
            idempotencyKey,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          createdBookings.push(booking);
          return booking;
        },
        findDetailById: async (id) => {
          const b = createdBookings.find((item) => item.id === id);
          return b ? { ...b, seats: [], payment: null } : null;
        },
        listByUserId: async (uid) => createdBookings.filter((b) => b.userId === uid),
      },
      paymentQueue: {
        add: async (name, data, opts) => {
          queuedJobs.push({ name, data, opts });
        },
      },
    });

    const userToken = jwt.sign({ email: 'buyer@seatsurge.local', role: ROLES.USER }, env.JWT_SECRET, {
      subject: userId,
      expiresIn: '1h',
    });
    const otherToken = jwt.sign({ email: 'other@seatsurge.local', role: ROLES.USER }, env.JWT_SECRET, {
      subject: otherUserId,
      expiresIn: '1h',
    });

    // 1. Hold seat
    const holdRes = await request(app)
      .post(`/shows/${showId}/holds`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ seatIds: [seatId] });
    expect(holdRes.status).toBe(201);
    const { holdId } = holdRes.body;

    // 2. Missing Idempotency-Key returns 400
    const missingKeyRes = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ holdId });
    expect(missingKeyRes.status).toBe(400);

    // 3. Send same Idempotency-Key 10 times sequentially
    const idemKey = 'checkout-key-001';
    const responses = [];
    for (let i = 0; i < 10; i += 1) {
      const res = await request(app)
        .post('/bookings')
        .set('Authorization', `Bearer ${userToken}`)
        .set('Idempotency-Key', idemKey)
        .send({ holdId });
      responses.push(res);
    }

    for (const res of responses) {
      expect(res.status).toBe(202);
      expect(res.body.bookingId).toBe(responses[0].body.bookingId);
      expect(res.body.status).toBe(BOOKING_STATUS.PENDING);
    }
    expect(createdBookings).toHaveLength(1);
    expect(queuedJobs).toHaveLength(1);

    // 4. Reusing same key with different payload returns 409
    const mismatchRes = await request(app)
      .post('/bookings')
      .set('Authorization', `Bearer ${userToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ holdId: crypto.randomUUID() });
    expect(mismatchRes.status).toBe(409);

    // 5. Polling GET /bookings/:id and GET /bookings
    const bookingId = responses[0].body.bookingId;
    const pollRes = await request(app)
      .get(`/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(pollRes.status).toBe(200);
    expect(pollRes.body.booking.id).toBe(bookingId);

    // Another user cannot read someone else's booking
    const forbiddenPoll = await request(app)
      .get(`/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(forbiddenPoll.status).toBe(403);

    const historyRes = await request(app)
      .get('/bookings')
      .set('Authorization', `Bearer ${userToken}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.bookings).toHaveLength(1);
  });
});
