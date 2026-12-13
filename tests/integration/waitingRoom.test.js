import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { ROLES } from '../../src/config/constants.js';
import { env } from '../../src/config/env.js';
import { WaitingRoomService } from '../../src/services/WaitingRoomService.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('Virtual waiting room HTTP integration', () => {
  test('blocks POST /holds without admission token when enabled, allows after admission', async () => {
    const redis = new MockRedis();
    const showId = crypto.randomUUID();
    const venueId = crypto.randomUUID();
    const seatId = crypto.randomUUID();
    const showRepository = {
      findById: async (id) =>
        id === showId
          ? {
              id: showId,
              venueId,
              status: 'ON_SALE',
              saleStartsAt: new Date(Date.now() - 60000).toISOString(),
            }
          : null,
    };
    const waitingRoomService = new WaitingRoomService({ showRepository, redis });

    const app = createApp({
      redis,
      waitingRoomService,
      showRepository,
      venueRepository: {
        findSeatsByVenueId: async () => [
          { id: seatId, venueId, rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 15000 },
        ],
      },
      bookingRepository: {
        findConflictingBookedSeats: async () => [],
      },
    });

    const adminToken = jwt.sign({ email: 'admin@seatsurge.local', role: ROLES.ADMIN }, env.JWT_SECRET, {
      subject: crypto.randomUUID(),
      expiresIn: '1h',
    });
    const userToken = jwt.sign({ email: 'fan@seatsurge.local', role: ROLES.USER }, env.JWT_SECRET, {
      subject: crypto.randomUUID(),
      expiresIn: '1h',
    });

    // Admin enables waiting room
    const cfgRes = await request(app)
      .post(`/admin/shows/${showId}/waiting-room`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true, admitPerSecond: 1, tokenTtlSeconds: 60 });
    expect(cfgRes.status).toBe(200);

    // Holding without joining queue is blocked (403)
    const blockedHold = await request(app)
      .post(`/shows/${showId}/holds`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ seatIds: [seatId] });
    expect(blockedHold.status).toBe(403);

    // User joins queue
    const joinRes = await request(app)
      .post(`/shows/${showId}/queue/join`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(joinRes.status).toBe(200);
    expect(joinRes.body.status).toBe('QUEUED');
    expect(joinRes.body.position).toBe(1);

    // Trigger admission batch
    await waitingRoomService.processAllActiveQueues();

    // Poll status -> ADMITTED with token
    const statusRes = await request(app)
      .get(`/shows/${showId}/queue/status`)
      .set('Authorization', `Bearer ${userToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.status).toBe('ADMITTED');

    // Now holding with X-Admission-Token succeeds (201)
    const allowedHold = await request(app)
      .post(`/shows/${showId}/holds`)
      .set('Authorization', `Bearer ${userToken}`)
      .set('X-Admission-Token', statusRes.body.admissionToken)
      .send({ seatIds: [seatId] });
    expect(allowedHold.status).toBe(201);
  });
});
