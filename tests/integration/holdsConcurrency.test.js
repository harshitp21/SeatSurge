import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { ROLES } from '../../src/config/constants.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('Seat holds concurrency & HTTP integration', () => {
  test('200 parallel hold requests for the same seat: exactly 1 succeeds (201) and 199 conflict (409)', async () => {
    const redis = new MockRedis();
    const showId = crypto.randomUUID();
    const venueId = crypto.randomUUID();
    const hotSeatId = crypto.randomUUID();

    const app = createApp({
      redis,
      showRepository: {
        findById: async (id) =>
          id === showId
            ? {
                id: showId,
                venueId,
                status: 'ON_SALE',
                saleStartsAt: new Date(Date.now() - 60000).toISOString(),
                startsAt: new Date(Date.now() + 86400000).toISOString(),
              }
            : null,
      },
      venueRepository: {
        findSeatsByVenueId: async () => [
          { id: hotSeatId, venueId, rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 15000 },
        ],
      },
      bookingRepository: {
        findConflictingBookedSeats: async () => [],
      },
    });

    // Generate 200 distinct user JWT tokens
    const tokens = Array.from({ length: 200 }, (_, i) =>
      jwt.sign({ email: `u${i}@seatsurge.local`, role: ROLES.USER }, env.JWT_SECRET, {
        subject: crypto.randomUUID(),
        expiresIn: '1h',
      })
    );

    const responses = await Promise.all(
      tokens.map((token) =>
        request(app)
          .post(`/shows/${showId}/holds`)
          .set('Authorization', `Bearer ${token}`)
          .send({ seatIds: [hotSeatId] })
      )
    );

    const successes = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(199);
    expect(conflicts[0].body.error.details.unavailableSeatIds).toEqual([hotSeatId]);

    // Winner can release the hold early, then another user can hold it
    const winnerToken = tokens[responses.findIndex((r) => r.status === 201)];
    const holdId = successes[0].body.holdId;

    const releaseRes = await request(app)
      .delete(`/holds/${holdId}`)
      .set('Authorization', `Bearer ${winnerToken}`);
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.released).toBe(true);

    const retryRes = await request(app)
      .post(`/shows/${showId}/holds`)
      .set('Authorization', `Bearer ${tokens[0]}`)
      .send({ seatIds: [hotSeatId] });
    expect(retryRes.status).toBe(201);
  });
});
