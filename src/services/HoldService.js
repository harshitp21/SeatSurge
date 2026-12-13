import crypto from 'node:crypto';
import { HOLD_TTL_SECONDS, MAX_SEATS_PER_HOLD, SHOW_STATUS } from '../config/constants.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.js';
import { ACQUIRE_HOLD_LUA, RELEASE_HOLD_LUA } from '../lib/luaScripts.js';
import { redisKeys } from '../lib/redisKeys.js';

export class HoldService {
  constructor({
    showRepository,
    venueRepository,
    bookingRepository,
    redis,
    holdTtlSeconds = HOLD_TTL_SECONDS,
    metrics = null,
    waitingRoomService = null,
  }) {
    this.showRepository = showRepository;
    this.venueRepository = venueRepository;
    this.bookingRepository = bookingRepository;
    this.redis = redis;
    this.holdTtlSeconds = holdTtlSeconds;
    this.metrics = metrics;
    this.waitingRoomService = waitingRoomService;
  }

  async createHold({ userId, showId, seatIds, admissionToken = null }) {
    if (!Array.isArray(seatIds) || seatIds.length === 0 || seatIds.length > MAX_SEATS_PER_HOLD) {
      throw new ValidationError(`You can hold between 1 and ${MAX_SEATS_PER_HOLD} seats at once`);
    }

    const uniqueSeatIds = [...new Set(seatIds)];
    if (uniqueSeatIds.length !== seatIds.length) {
      throw new ValidationError('Duplicate seatIds are not allowed in a single hold');
    }

    if (this.waitingRoomService) {
      await this.waitingRoomService.assertCanHold({ showId, userId, admissionToken });
    }

    const show = await this.showRepository.findById(showId);
    if (!show) {
      throw new NotFoundError('Show not found');
    }

    if (show.status !== SHOW_STATUS.ON_SALE) {
      throw new ConflictError(`Show is not open for booking (status: ${show.status})`);
    }

    if (new Date(show.saleStartsAt) > new Date()) {
      throw new ConflictError('Ticket sale has not started yet for this show');
    }

    const venueSeats = await this.venueRepository.findSeatsByVenueId(show.venueId);
    const seatById = new Map(venueSeats.map((s) => [s.id, s]));

    const selectedSeats = [];
    for (const seatId of uniqueSeatIds) {
      const seat = seatById.get(seatId);
      if (!seat) {
        throw new ValidationError(`Seat ${seatId} does not belong to this show's venue`);
      }
      selectedSeats.push(seat);
    }

    // Check Postgres booking_seats before acquiring Redis locks so confirmed seats fail fast.
    const bookedConflicts = await this.bookingRepository.findConflictingBookedSeats(
      showId,
      uniqueSeatIds
    );
    if (bookedConflicts.length > 0) {
      this.metrics?.incHoldConflict();
      throw new ConflictError('One or more requested seats are already booked', {
        unavailableSeatIds: bookedConflicts,
      });
    }

    const holdId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + this.holdTtlSeconds * 1000).toISOString();
    const totalAmount = selectedSeats.reduce((sum, seat) => sum + seat.basePrice, 0);

    const holdPayload = JSON.stringify({
      holdId,
      userId,
      showId,
      seatIds: uniqueSeatIds,
      seats: selectedSeats.map((s) => ({
        id: s.id,
        rowLabel: s.rowLabel,
        seatNumber: s.seatNumber,
        category: s.category,
        basePrice: s.basePrice,
      })),
      totalAmount,
      expiresAt,
    });

    const lockKeys = uniqueSeatIds.map((seatId) => redisKeys.seatLock(showId, seatId));
    const holdKey = redisKeys.hold(holdId);

    const [acquired, unavailableSeatIds] = await this.redis.eval(
      ACQUIRE_HOLD_LUA,
      lockKeys.length + 1,
      ...lockKeys,
      holdKey,
      holdId,
      String(this.holdTtlSeconds),
      holdPayload,
      ...uniqueSeatIds
    );

    if (Number(acquired) !== 1) {
      this.metrics?.incHoldConflict();
      throw new ConflictError('One or more requested seats are currently held by another user', {
        unavailableSeatIds: unavailableSeatIds || [],
      });
    }

    // Re-check Postgres AFTER acquiring the Redis lock to close the TOCTOU window
    // between another worker committing booking_seats and releasing the Redis lock.
    const postLockBookedConflicts = await this.bookingRepository.findConflictingBookedSeats(
      showId,
      uniqueSeatIds
    );
    if (postLockBookedConflicts.length > 0) {
      await this.releaseHoldSystem({ holdId, showId, seatIds: uniqueSeatIds });
      this.metrics?.incHoldConflict();
      throw new ConflictError('One or more requested seats are already booked', {
        unavailableSeatIds: postLockBookedConflicts,
      });
    }

    return {
      holdId,
      showId,
      seatIds: uniqueSeatIds,
      totalAmount,
      expiresAt,
      ttlSeconds: this.holdTtlSeconds,
    };
  }

  async getHoldForUser(holdId, userId) {
    const raw = await this.redis.get(redisKeys.hold(holdId));
    if (!raw) {
      throw new NotFoundError('Hold not found or expired');
    }

    const hold = JSON.parse(raw);
    if (hold.userId !== userId) {
      throw new ForbiddenError('You do not own this seat hold');
    }

    return hold;
  }

  async releaseHold({ holdId, userId }) {
    const hold = await this.getHoldForUser(holdId, userId);
    const holdKey = redisKeys.hold(holdId);
    const lockKeys = hold.seatIds.map((seatId) => redisKeys.seatLock(hold.showId, seatId));

    const result = await this.redis.eval(
      RELEASE_HOLD_LUA,
      1 + lockKeys.length,
      holdKey,
      ...lockKeys,
      holdId,
      userId
    );

    if (Number(result) === -1) {
      throw new ForbiddenError('You do not own this seat hold');
    }
    if (Number(result) === 0) {
      throw new NotFoundError('Hold not found or expired');
    }

    return { released: true, holdId };
  }

  /**
   * System-level release used by payment workers after booking confirmation or failure.
   * Still uses compare-and-delete so an expired lock re-acquired by another user is never removed.
   */
  async releaseHoldSystem({ holdId, showId, seatIds }) {
    const holdKey = redisKeys.hold(holdId);
    const lockKeys = seatIds.map((seatId) => redisKeys.seatLock(showId, seatId));

    await this.redis.eval(
      RELEASE_HOLD_LUA,
      1 + lockKeys.length,
      holdKey,
      ...lockKeys,
      holdId,
      ''
    );
  }
}
