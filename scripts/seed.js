import bcrypt from 'bcrypt';
import { env } from '../src/config/env.js';
import { ROLES, SHOW_STATUS } from '../src/config/constants.js';
import { pool, closePool } from '../src/lib/db.js';
import { logger } from '../src/lib/logger.js';
import { UserRepository } from '../src/repositories/UserRepository.js';
import { VenueRepository } from '../src/repositories/VenueRepository.js';
import { EventRepository } from '../src/repositories/EventRepository.js';
import { ShowRepository } from '../src/repositories/ShowRepository.js';
import { buildSeatGrid } from '../src/services/AdminService.js';

const TEST_USER_COUNT = 1000;

/**
 * Returns an ISO UTC timestamp for `daysAhead` days from today at an evening IST time.
 */
function eveningIstIso(daysAhead, hourIst, minuteIst = 0) {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const nowIst = new Date(Date.now() + istOffsetMs);
  nowIst.setUTCDate(nowIst.getUTCDate() + daysAhead);
  nowIst.setUTCHours(hourIst, minuteIst, 0, 0);
  return new Date(nowIst.getTime() - istOffsetMs).toISOString();
}

const VENUES_SPEC = [
  {
    name: 'Kamani Courtyard Theatre',
    city: 'New Delhi',
    grid: {
      rows: 8,
      seatsPerRow: 8,
      categories: [
        { rows: ['A', 'B'], category: 'FRONT', basePrice: 120000 },
        { rows: ['C', 'D', 'E'], category: 'BALCONY', basePrice: 80000 },
      ],
      defaultCategory: 'GALLERY',
      defaultPrice: 40000,
    },
  },
  {
    name: 'Bandra Loft Studio',
    city: 'Mumbai',
    grid: {
      rows: 6,
      seatsPerRow: 8,
      categories: [{ rows: ['A', 'B'], category: 'FRONT', basePrice: 75000 }],
      defaultCategory: 'STANDARD',
      defaultPrice: 30000,
    },
  },
  {
    name: 'Kalabharati Music Sabhagriha',
    city: 'Pune',
    grid: {
      rows: 8,
      seatsPerRow: 10,
      categories: [
        { rows: ['A', 'B'], category: 'VIP', basePrice: 150000 },
        { rows: ['C', 'D'], category: 'GOLD', basePrice: 90000 },
      ],
      defaultCategory: 'STANDARD',
      defaultPrice: 35000,
    },
  },
  {
    // 10x10 = 100 seats used by k6 flash-sale & verification scripts
    name: 'Prithvi Courtyard Hall',
    city: 'Bengaluru',
    grid: {
      rows: 10,
      seatsPerRow: 10,
      categories: [
        { rows: ['A', 'B'], category: 'VIP', basePrice: 250000 },
        { rows: ['C', 'D', 'E'], category: 'GOLD', basePrice: 120000 },
      ],
      defaultCategory: 'STANDARD',
      defaultPrice: 50000,
    },
  },
];

// Listed so the 100-seat show ("Aarav Mehta Quartet: Monsoon Sessions") is created LAST,
// keeping it as events[0] / shows[0] under `ORDER BY created_at DESC` for loadtest scripts.
const EVENTS_SPEC = [
  {
    title: 'The Waiting Room (Two-Act Theatre)',
    description: 'An ensemble drama set inside an overnight railway waiting room.',
    venueName: 'Kamani Courtyard Theatre',
    daysAhead: 12,
    hourIst: 19,
    minuteIst: 0,
  },
  {
    title: 'Rohan Kulkarni: Half-Baked Thoughts',
    description: 'Seventy minutes of new stand-up material on cities and bad roommates.',
    venueName: 'Bandra Loft Studio',
    daysAhead: 18,
    hourIst: 20,
    minuteIst: 30,
  },
  {
    title: 'Sitar & Tabla Jugalbandi: Evening Ragas',
    description: 'Hindustani classical duet featuring Raga Yaman and Raga Bageshri.',
    venueName: 'Kalabharati Music Sabhagriha',
    daysAhead: 26,
    hourIst: 19,
    minuteIst: 0,
  },
  {
    title: 'Monsoon Archive: 35mm Restoration Screening',
    description: 'Restored 1974 independent feature followed by a brief Q&A.',
    venueName: 'Bandra Loft Studio',
    daysAhead: 35,
    hourIst: 19,
    minuteIst: 30,
  },
  {
    title: 'Noor-e-Ghazal: Mehfil at Dusk',
    description: 'Intimate acoustic ghazal recital with harmonium and sarangi.',
    venueName: 'Kamani Courtyard Theatre',
    daysAhead: 49,
    hourIst: 19,
    minuteIst: 30,
  },
  {
    title: 'Glass House: Contemporary Theatre',
    description: 'Minimalist three-character play exploring memory and family letters.',
    venueName: 'Kalabharati Music Sabhagriha',
    daysAhead: 64,
    hourIst: 20,
    minuteIst: 0,
  },
  {
    title: 'Aarav Mehta Quartet: Monsoon Sessions',
    description: 'Live jazz and brass quartet performing original compositions.',
    venueName: 'Prithvi Courtyard Hall',
    daysAhead: 8,
    hourIst: 19,
    minuteIst: 30,
  },
];

async function seed() {
  const userRepo = new UserRepository(pool);
  const venueRepo = new VenueRepository(pool);
  const eventRepo = new EventRepository(pool);
  const showRepo = new ShowRepository(pool);

  // Clean up legacy test entries if they exist and have no bookings
  await pool.query(
    `DELETE FROM shows s
     USING events e
     WHERE s.event_id = e.id
       AND e.title = 'Midnight Synthwave Live'
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.show_id = s.id)`
  );
  await pool.query(
    `DELETE FROM events e
     WHERE e.title = 'Midnight Synthwave Live'
       AND NOT EXISTS (SELECT 1 FROM shows s WHERE s.event_id = e.id)`
  );
  await pool.query(
    `DELETE FROM venues v
     WHERE v.name = 'SeatSurge Arena'
       AND NOT EXISTS (SELECT 1 FROM shows s WHERE s.venue_id = v.id)`
  );

  // 1. Seed admin user
  const adminEmail = 'admin@seatsurge.local';
  let admin = await userRepo.findByEmail(adminEmail);
  if (!admin) {
    const adminPasswordHash = await bcrypt.hash('AdminPass123!', env.BCRYPT_ROUNDS);
    admin = await userRepo.create({
      name: 'SeatSurge Admin',
      email: adminEmail,
      passwordHash: adminPasswordHash,
      role: ROLES.ADMIN,
    });
    logger.info({ email: adminEmail }, 'Created seed admin user');
  }

  // 2. Seed 1000 test users (hash once and batch insert in chunks of 250)
  const testUserPasswordHash = await bcrypt.hash('Password123!', env.BCRYPT_ROUNDS);
  const testUsers = Array.from({ length: TEST_USER_COUNT }, (_, idx) => ({
    name: `Member ${idx + 1}`,
    email: `user${idx + 1}@seatsurge.local`,
    passwordHash: testUserPasswordHash,
    role: ROLES.USER,
  }));

  let insertedUsers = 0;
  const chunkSize = 250;
  for (let i = 0; i < testUsers.length; i += chunkSize) {
    insertedUsers += await userRepo.bulkCreateIgnoreConflicts(testUsers.slice(i, i + chunkSize));
  }
  logger.info({ insertedUsers, totalTarget: TEST_USER_COUNT }, 'Seeded test users');

  // 3. Seed venues
  const existingVenues = await venueRepo.list();
  const venueByName = new Map(existingVenues.map((v) => [v.name, v]));

  for (const spec of VENUES_SPEC) {
    if (!venueByName.has(spec.name)) {
      const seats = buildSeatGrid(spec.grid);
      const created = await venueRepo.createWithSeats(
        { name: spec.name, city: spec.city },
        seats
      );
      venueByName.set(spec.name, created);
      logger.info({ venueId: created.id, name: spec.name, seatCount: created.seatCount }, 'Created seed venue');
    }
  }

  // 4. Seed events + shows sequentially so created_at ordering is deterministic
  const existingEvents = await eventRepo.list();
  const eventByTitle = new Map(existingEvents.map((e) => [e.title, e]));
  const saleStartedAt = new Date(Date.now() - 60 * 1000).toISOString();

  let primaryShowId = null;
  for (const spec of EVENTS_SPEC) {
    let event = eventByTitle.get(spec.title);
    if (!event) {
      event = await eventRepo.create({
        title: spec.title,
        description: spec.description,
      });
      eventByTitle.set(spec.title, event);
      logger.info({ eventId: event.id, title: spec.title }, 'Created seed event');
    }

    const existingShows = await showRepo.listByEventId(event.id);
    let show = existingShows[0];
    const targetStartsAt = eveningIstIso(spec.daysAhead, spec.hourIst, spec.minuteIst);
    if (!show) {
      const venue = venueByName.get(spec.venueName);
      show = await showRepo.create({
        eventId: event.id,
        venueId: venue.id,
        saleStartsAt: saleStartedAt,
        startsAt: targetStartsAt,
        status: SHOW_STATUS.ON_SALE,
      });
      logger.info({ showId: show.id, event: spec.title, venue: spec.venueName }, 'Created seed show');
    } else if (new Date(show.startsAt).getUTCSeconds() !== 0 || new Date(show.startsAt).getUTCMilliseconds() !== 0) {
      await pool.query('UPDATE shows SET starts_at = $1 WHERE id = $2', [targetStartsAt, show.id]);
      logger.info({ showId: show.id, startsAt: targetStartsAt }, 'Normalized legacy seed show time');
    }

    primaryShowId = show.id;
    // Ensure distinct created_at timestamps for ORDER BY created_at DESC
    await new Promise((resolve) => setTimeout(resolve, 15));
  }

  logger.info(
    {
      adminEmail,
      sampleUserEmail: 'user1@seatsurge.local',
      venues: venueByName.size,
      events: eventByTitle.size,
      primary100SeatShowId: primaryShowId,
    },
    'Seed completed'
  );
}

seed()
  .then(() => closePool())
  .catch(async (err) => {
    logger.error({ err }, 'Seed failed');
    await closePool();
    process.exit(1);
  });
