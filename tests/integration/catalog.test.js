import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { ROLES, SEAT_STATUS } from '../../src/config/constants.js';
import { redisKeys } from '../../src/lib/redisKeys.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('Browsing & seat map HTTP integration', () => {
  test('GET /events, /events/:id, /shows/:id, and /shows/:id/seats with cache invalidation', async () => {
    const redis = new MockRedis();
    const adminId = crypto.randomUUID();
    const venueId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const showId = crypto.randomUUID();
    const seatA1 = crypto.randomUUID();
    const seatA2 = crypto.randomUUID();
    const seatA3 = crypto.randomUUID();

    const adminHash = await bcrypt.hash('AdminPass123!', 4);
    const events = [{ id: eventId, title: 'Synthwave Live', description: 'Live set' }];
    const shows = [
      {
        id: showId,
        eventId,
        venueId,
        startsAt: '2027-02-01T18:00:00.000Z',
        saleStartsAt: '2027-01-01T10:00:00.000Z',
        status: 'ON_SALE',
        event: { id: eventId, title: 'Synthwave Live', description: 'Live set' },
        venue: { id: venueId, name: 'Arena', city: 'Bengaluru' },
      },
    ];
    const seats = [
      { id: seatA1, venueId, rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 15000 },
      { id: seatA2, venueId, rowLabel: 'A', seatNumber: 2, category: 'VIP', basePrice: 15000 },
      { id: seatA3, venueId, rowLabel: 'A', seatNumber: 3, category: 'VIP', basePrice: 15000 },
    ];

    await redis.set(redisKeys.seatLock(showId, seatA2), 'hold-abc', 'EX', 300);

    const app = createApp({
      redis,
      userRepository: {
        findByEmail: async (email) =>
          email === 'admin@seatsurge.local'
            ? { id: adminId, name: 'Admin', email, passwordHash: adminHash, role: ROLES.ADMIN }
            : null,
      },
      venueRepository: {
        findById: async (id) => (id === venueId ? { id: venueId, name: 'Arena', city: 'Bengaluru' } : null),
        findSeatsByVenueId: async () => seats,
      },
      eventRepository: {
        list: async () => events,
        findById: async (id) => events.find((e) => e.id === id) || null,
        create: async ({ title, description }) => {
          const created = { id: crypto.randomUUID(), title, description };
          events.push(created);
          return created;
        },
      },
      showRepository: {
        listByEventId: async (eid) => shows.filter((s) => s.eventId === eid),
        findDetailById: async (id) => shows.find((s) => s.id === id) || null,
      },
      bookingRepository: {
        findBookedSeatIdsByShowId: async () => [seatA3],
      },
    });

    // Warm cache with GET /events
    const listRes1 = await request(app).get('/events');
    expect(listRes1.status).toBe(200);
    expect(listRes1.body.events).toHaveLength(1);

    // Admin creates a second event -> should invalidate events cache
    const loginRes = await request(app).post('/auth/login').send({
      email: 'admin@seatsurge.local',
      password: 'AdminPass123!',
    });
    const adminToken = loginRes.body.token;

    await request(app)
      .post('/admin/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Indie Night', description: 'Acoustic' });

    const listRes2 = await request(app).get('/events');
    expect(listRes2.status).toBe(200);
    expect(listRes2.body.events).toHaveLength(2);

    // GET /events/:id
    const eventRes = await request(app).get(`/events/${eventId}`);
    expect(eventRes.status).toBe(200);
    expect(eventRes.body.event.shows).toHaveLength(1);

    // GET /shows/:id
    const showRes = await request(app).get(`/shows/${showId}`);
    expect(showRes.status).toBe(200);
    expect(showRes.body.show.venue.name).toBe('Arena');

    // GET /shows/:id/seats
    const seatsRes = await request(app).get(`/shows/${showId}/seats`);
    expect(seatsRes.status).toBe(200);
    expect(seatsRes.body.summary).toEqual({ total: 3, available: 1, held: 1, booked: 1 });
    expect(seatsRes.body.seats.find((s) => s.id === seatA1).status).toBe(SEAT_STATUS.AVAILABLE);
    expect(seatsRes.body.seats.find((s) => s.id === seatA2).status).toBe(SEAT_STATUS.HELD);
    expect(seatsRes.body.seats.find((s) => s.id === seatA3).status).toBe(SEAT_STATUS.BOOKED);
  });
});

