import { CatalogService } from '../../src/services/CatalogService.js';
import { SEAT_STATUS } from '../../src/config/constants.js';
import { redisKeys } from '../../src/lib/redisKeys.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('CatalogService', () => {
  test('uses Redis cache-aside for events and invalidates on update', async () => {
    const redis = new MockRedis();
    let dbCalls = 0;
    const events = [{ id: 'evt-1', title: 'Concert', description: 'Live' }];

    const catalogService = new CatalogService({
      eventRepository: {
        list: async () => {
          dbCalls += 1;
          return events;
        },
        findById: async () => events[0],
      },
      showRepository: { listByEventId: async () => [], findDetailById: async () => null },
      venueRepository: { findSeatsByVenueId: async () => [] },
      bookingRepository: { findBookedSeatIdsByShowId: async () => [] },
      redis,
    });

    const first = await catalogService.listEvents();
    const second = await catalogService.listEvents();
    expect(first).toEqual(events);
    expect(second).toEqual(events);
    expect(dbCalls).toBe(1);

    await catalogService.invalidateEventsList();
    await catalogService.listEvents();
    expect(dbCalls).toBe(2);
  });

  test('getShowSeats merges AVAILABLE, HELD (Redis MGET), and BOOKED (Postgres/cache)', async () => {
    const redis = new MockRedis();
    const showId = 'show-1';
    const seats = [
      { id: 'seat-1', rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 15000 },
      { id: 'seat-2', rowLabel: 'A', seatNumber: 2, category: 'VIP', basePrice: 15000 },
      { id: 'seat-3', rowLabel: 'A', seatNumber: 3, category: 'VIP', basePrice: 15000 },
    ];

    // seat-2 is held in Redis, seat-3 is booked in Postgres
    await redis.set(redisKeys.seatLock(showId, 'seat-2'), 'hold-123', 'EX', 300);

    const catalogService = new CatalogService({
      eventRepository: {},
      showRepository: {
        findDetailById: async () => ({
          id: showId,
          venueId: 'venue-1',
          eventId: 'evt-1',
          status: 'ON_SALE',
        }),
      },
      venueRepository: { findSeatsByVenueId: async () => seats },
      bookingRepository: { findBookedSeatIdsByShowId: async () => ['seat-3'] },
      redis,
    });

    const result = await catalogService.getShowSeats(showId);
    expect(result.summary).toEqual({ total: 3, available: 1, held: 1, booked: 1 });
    expect(result.seats.map((s) => [s.id, s.status])).toEqual([
      ['seat-1', SEAT_STATUS.AVAILABLE],
      ['seat-2', SEAT_STATUS.HELD],
      ['seat-3', SEAT_STATUS.BOOKED],
    ]);
  });
});

