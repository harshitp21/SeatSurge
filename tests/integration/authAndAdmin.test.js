import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { ROLES } from '../../src/config/constants.js';
import { MockRedis } from '../helpers/mockRedis.js';

function createMockRepos() {
  const users = [];
  const venues = [];
  const seats = [];
  const events = [];
  const shows = [];

  return {
    users,
    userRepository: {
      async create({ name, email, passwordHash, role }) {
        const record = {
          id: crypto.randomUUID(),
          name,
          email,
          passwordHash,
          role,
          createdAt: new Date().toISOString(),
        };
        users.push(record);
        return { id: record.id, name, email, role, createdAt: record.createdAt };
      },
      async findByEmail(email) {
        return users.find((u) => u.email === email) || null;
      },
      async findById(id) {
        const u = users.find((item) => item.id === id);
        if (!u) return null;
        return { id: u.id, name: u.name, email: u.email, role: u.role, createdAt: u.createdAt };
      },
    },
    venueRepository: {
      async createWithSeats({ name, city }, grid) {
        const venue = { id: crypto.randomUUID(), name, city, createdAt: new Date().toISOString() };
        venues.push(venue);
        for (const s of grid) {
          seats.push({ id: crypto.randomUUID(), venueId: venue.id, ...s });
        }
        return { ...venue, seatCount: grid.length };
      },
      async list() {
        return venues.map((v) => ({
          ...v,
          seatCount: seats.filter((s) => s.venueId === v.id).length,
        }));
      },
      async findById(id) {
        return venues.find((v) => v.id === id) || null;
      },
      async findSeatsByVenueId(venueId) {
        return seats.filter((s) => s.venueId === venueId);
      },
    },
    eventRepository: {
      async create({ title, description }) {
        const event = { id: crypto.randomUUID(), title, description, createdAt: new Date().toISOString() };
        events.push(event);
        return event;
      },
      async findById(id) {
        return events.find((e) => e.id === id) || null;
      },
    },
    showRepository: {
      async create(payload) {
        const show = { id: crypto.randomUUID(), ...payload, createdAt: new Date().toISOString() };
        shows.push(show);
        return show;
      },
    },
  };
}

describe('Auth & Admin HTTP integration', () => {
  test('register, login, /auth/me, and RBAC enforcement on /admin routes', async () => {
    const repos = createMockRepos();
    const adminPasswordHash = await bcrypt.hash('AdminPass123!', 4);
    await repos.userRepository.create({
      name: 'Admin User',
      email: 'admin@seatsurge.local',
      passwordHash: adminPasswordHash,
      role: ROLES.ADMIN,
    });

    const app = createApp({
      redis: new MockRedis(),
      userRepository: repos.userRepository,
      venueRepository: repos.venueRepository,
      eventRepository: repos.eventRepository,
      showRepository: repos.showRepository,
    });

    // Health check includes X-Request-Id
    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['x-request-id']).toBeTruthy();

    // Register normal user
    const regRes = await request(app).post('/auth/register').send({
      name: 'Test User',
      email: 'user@example.com',
      password: 'Password123!',
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.user.role).toBe('USER');
    const userToken = regRes.body.token;

    // Fetch /auth/me
    const meRes = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${userToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('user@example.com');

    // Standard user is blocked from /admin routes
    const forbiddenRes = await request(app)
      .post('/admin/venues')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ name: 'Arena', city: 'Delhi', rows: 2, seatsPerRow: 5 });
    expect(forbiddenRes.status).toBe(403);

    // Admin login
    const adminLoginRes = await request(app).post('/auth/login').send({
      email: 'admin@seatsurge.local',
      password: 'AdminPass123!',
    });
    expect(adminLoginRes.status).toBe(200);
    const adminToken = adminLoginRes.body.token;

    // Admin creates venue (10x10 = 100 seats)
    const venueRes = await request(app)
      .post('/admin/venues')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Grand Hall',
        city: 'Mumbai',
        rows: 10,
        seatsPerRow: 10,
        categories: [{ rows: ['A', 'B'], category: 'VIP', basePrice: 15000 }],
        defaultCategory: 'STANDARD',
        defaultPrice: 5000,
      });
    expect(venueRes.status).toBe(201);
    expect(venueRes.body.venue.seatCount).toBe(100);

    // Admin creates event
    const eventRes = await request(app)
      .post('/admin/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Tech Fest', description: 'Live show' });
    expect(eventRes.status).toBe(201);

    // Admin creates show
    const showRes = await request(app)
      .post('/admin/shows')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        eventId: eventRes.body.event.id,
        venueId: venueRes.body.venue.id,
        saleStartsAt: '2027-01-01T10:00:00.000Z',
        startsAt: '2027-01-05T18:00:00.000Z',
      });
    expect(showRes.status).toBe(201);
    expect(showRes.body.show.status).toBe('ON_SALE');
    expect(env.NODE_ENV).toBeDefined();
  });
});

