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

const SEED_VENUE_NAME = 'SeatSurge Arena';
const SEED_EVENT_TITLE = 'Midnight Synthwave Live';
const TEST_USER_COUNT = 1000;

async function seed() {
  const userRepo = new UserRepository(pool);
  const venueRepo = new VenueRepository(pool);
  const eventRepo = new EventRepository(pool);
  const showRepo = new ShowRepository(pool);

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
    name: `Load User ${idx + 1}`,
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

  // 3. Seed venue with 10x10 = 100 seats (VIP, GOLD, STANDARD tiers)
  const existingVenues = await venueRepo.list();
  let venue = existingVenues.find((v) => v.name === SEED_VENUE_NAME);
  if (!venue) {
    const seats = buildSeatGrid({
      rows: 10,
      seatsPerRow: 10,
      categories: [
        { rows: ['A', 'B'], category: 'VIP', basePrice: 15000 },
        { rows: ['C', 'D', 'E'], category: 'GOLD', basePrice: 10000 },
      ],
      defaultCategory: 'STANDARD',
      defaultPrice: 5000,
    });
    venue = await venueRepo.createWithSeats(
      { name: SEED_VENUE_NAME, city: 'Bengaluru' },
      seats
    );
    logger.info({ venueId: venue.id, seatCount: venue.seatCount }, 'Created seed venue');
  }

  // 4. Seed event + show
  const existingEvents = await eventRepo.list();
  let event = existingEvents.find((e) => e.title === SEED_EVENT_TITLE);
  if (!event) {
    event = await eventRepo.create({
      title: SEED_EVENT_TITLE,
      description: 'High-concurrency flash-sale benchmark concert.',
    });
    logger.info({ eventId: event.id }, 'Created seed event');
  }

  const existingShows = await showRepo.listByEventId(event.id);
  let show = existingShows[0];
  if (!show) {
    const now = Date.now();
    show = await showRepo.create({
      eventId: event.id,
      venueId: venue.id,
      saleStartsAt: new Date(now - 60 * 1000).toISOString(),
      startsAt: new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString(),
      status: SHOW_STATUS.ON_SALE,
    });
    logger.info({ showId: show.id }, 'Created seed show');
  }

  logger.info(
    {
      adminEmail,
      sampleUserEmail: 'user1@seatsurge.local',
      venueId: venue.id,
      eventId: event.id,
      showId: show.id,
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
