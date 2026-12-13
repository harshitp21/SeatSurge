import crypto from 'node:crypto';
import { HoldService } from '../../src/services/HoldService.js';
import { ConflictError, ForbiddenError } from '../../src/lib/errors.js';
import { redisKeys } from '../../src/lib/redisKeys.js';
import { MockRedis } from '../helpers/mockRedis.js';

describe('HoldService', () => {
  const showId = crypto.randomUUID();
  const venueId = crypto.randomUUID();
  const seat1 = crypto.randomUUID();
  const seat2 = crypto.randomUUID();

  function buildService(redis, bookedSeats = []) {
    return new HoldService({
      showRepository: {
        findById: async () => ({
          id: showId,
          venueId,
          status: 'ON_SALE',
          saleStartsAt: new Date(Date.now() - 60000).toISOString(),
          startsAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      },
      venueRepository: {
        findSeatsByVenueId: async () => [
          { id: seat1, venueId, rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 15000 },
          { id: seat2, venueId, rowLabel: 'A', seatNumber: 2, category: 'VIP', basePrice: 15000 },
        ],
      },
      bookingRepository: {
        findConflictingBookedSeats: async (_sid, ids) => ids.filter((id) => bookedSeats.includes(id)),
      },
      redis,
      holdTtlSeconds: 300,
    });
  }

  test('enforces all-or-nothing locking when one of multiple seats is already held', async () => {
    const redis = new MockRedis();
    const holdService = buildService(redis);

    // User 1 holds seat2
    await holdService.createHold({ userId: 'user-1', showId, seatIds: [seat2] });

    // User 2 tries to hold [seat1, seat2] -> must fail AND leave seat1 unlocked!
    await expect(
      holdService.createHold({ userId: 'user-2', showId, seatIds: [seat1, seat2] })
    ).rejects.toThrow(ConflictError);

    expect(await redis.get(redisKeys.seatLock(showId, seat1))).toBeNull();
    expect(await redis.get(redisKeys.seatLock(showId, seat2))).not.toBeNull();
  });

  test('prevents another user from releasing a hold', async () => {
    const redis = new MockRedis();
    const holdService = buildService(redis);

    const hold = await holdService.createHold({ userId: 'user-1', showId, seatIds: [seat1] });

    await expect(
      holdService.releaseHold({ holdId: hold.holdId, userId: 'user-2' })
    ).rejects.toThrow(ForbiddenError);

    // Lock still intact
    expect(await redis.get(redisKeys.seatLock(showId, seat1))).toBe(hold.holdId);

    // Owner can release
    const released = await holdService.releaseHold({ holdId: hold.holdId, userId: 'user-1' });
    expect(released.released).toBe(true);
    expect(await redis.get(redisKeys.seatLock(showId, seat1))).toBeNull();
  });

  test('automatically releases seats when TTL expires', async () => {
    const redis = new MockRedis();
    const holdService = new HoldService({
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
          { id: seat1, venueId, rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 15000 },
        ],
      },
      bookingRepository: { findConflictingBookedSeats: async () => [] },
      redis,
      holdTtlSeconds: 0.05, // 50ms for fast expiry verification
    });

    await holdService.createHold({ userId: 'user-1', showId, seatIds: [seat1] });
    await new Promise((resolve) => setTimeout(resolve, 75));

    // Another user can now acquire the expired seat
    const hold2 = await holdService.createHold({ userId: 'user-2', showId, seatIds: [seat1] });
    expect(hold2.seatIds).toEqual([seat1]);
  });

  test('releases Redis lock and throws ConflictError if seat was booked in Postgres during lock acquisition (TOCTOU guard)', async () => {
    const redis = new MockRedis();
    let callCount = 0;
    const holdService = new HoldService({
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
          { id: seat1, venueId, rowLabel: 'A', seatNumber: 1, category: 'VIP', basePrice: 15000 },
        ],
      },
      bookingRepository: {
        // First pre-check sees [] (before commit), post-lock check sees [seat1] (after commit)
        findConflictingBookedSeats: async () => {
          callCount += 1;
          return callCount === 1 ? [] : [seat1];
        },
      },
      redis,
      holdTtlSeconds: 300,
    });

    await expect(
      holdService.createHold({ userId: 'user-1', showId, seatIds: [seat1] })
    ).rejects.toThrow(ConflictError);

    expect(await redis.get(redisKeys.seatLock(showId, seat1))).toBeNull();
  });
});
