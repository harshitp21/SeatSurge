import { SEAT_STATUS } from '../config/constants.js';
import { NotFoundError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { redisKeys } from '../lib/redisKeys.js';

export class CatalogService {
  constructor({
    eventRepository,
    showRepository,
    venueRepository,
    bookingRepository,
    redis,
    cacheTtlSeconds = 60,
    bookedCacheTtlSeconds = 30,
  }) {
    this.eventRepository = eventRepository;
    this.showRepository = showRepository;
    this.venueRepository = venueRepository;
    this.bookingRepository = bookingRepository;
    this.redis = redis;
    this.cacheTtlSeconds = cacheTtlSeconds;
    this.bookedCacheTtlSeconds = bookedCacheTtlSeconds;
  }

  async listEvents({ bypassCache = false } = {}) {
    const key = redisKeys.eventsList();
    return this.#cacheAside(key, this.cacheTtlSeconds, bypassCache, () =>
      this.eventRepository.list()
    );
  }

  async getEventById(eventId, { bypassCache = false } = {}) {
    const key = redisKeys.eventDetail(eventId);
    const result = await this.#cacheAside(key, this.cacheTtlSeconds, bypassCache, async () => {
      const event = await this.eventRepository.findById(eventId);
      if (!event) return null;
      const shows = await this.showRepository.listByEventId(eventId);
      return { ...event, shows };
    });

    if (!result) {
      throw new NotFoundError('Event not found');
    }
    return result;
  }

  async getShowById(showId, { bypassCache = false } = {}) {
    const key = redisKeys.showDetail(showId);
    const show = await this.#cacheAside(key, this.cacheTtlSeconds, bypassCache, () =>
      this.showRepository.findDetailById(showId)
    );

    if (!show) {
      throw new NotFoundError('Show not found');
    }
    return show;
  }

  /**
   * Builds the live seat map for a show:
   * - Static seat grid from Redis layout cache / Postgres
   * - BOOKED seats from Postgres (cached in Redis, invalidated on confirm/cancel)
   * - HELD seats via a single Redis MGET over all seat_lock:{showId}:{seatId} keys
   */
  async getShowSeats(showId, { bypassCache = false } = {}) {
    const show = await this.getShowById(showId, { bypassCache });

    const seats = await this.#cacheAside(
      redisKeys.showLayout(showId),
      this.cacheTtlSeconds * 5,
      bypassCache,
      () => this.venueRepository.findSeatsByVenueId(show.venueId)
    );

    const bookedSeatIds = await this.#cacheAside(
      redisKeys.showBookedSeats(showId),
      this.bookedCacheTtlSeconds,
      bypassCache,
      () => this.bookingRepository.findBookedSeatIdsByShowId(showId)
    );
    const bookedSet = new Set(bookedSeatIds);

    let lockValues = new Array(seats.length).fill(null);
    if (seats.length > 0) {
      const lockKeys = seats.map((seat) => redisKeys.seatLock(showId, seat.id));
      lockValues = await this.redis.mget(...lockKeys);
    }

    const mappedSeats = seats.map((seat, idx) => {
      let status = SEAT_STATUS.AVAILABLE;
      if (bookedSet.has(seat.id)) {
        status = SEAT_STATUS.BOOKED;
      } else if (lockValues[idx] !== null && lockValues[idx] !== undefined) {
        status = SEAT_STATUS.HELD;
      }

      return {
        ...seat,
        status,
      };
    });

    return {
      show,
      seats: mappedSeats,
      summary: {
        total: mappedSeats.length,
        available: mappedSeats.filter((s) => s.status === SEAT_STATUS.AVAILABLE).length,
        held: mappedSeats.filter((s) => s.status === SEAT_STATUS.HELD).length,
        booked: mappedSeats.filter((s) => s.status === SEAT_STATUS.BOOKED).length,
      },
    };
  }

  async invalidateEventsList() {
    await this.#safeDel(redisKeys.eventsList());
  }

  async invalidateEvent(eventId) {
    await this.#safeDel(redisKeys.eventDetail(eventId), redisKeys.eventsList());
  }

  async invalidateShow(showId) {
    await this.#safeDel(redisKeys.showDetail(showId), redisKeys.showLayout(showId));
  }

  async invalidateBookedSeats(showId) {
    await this.#safeDel(redisKeys.showBookedSeats(showId));
  }

  async #cacheAside(key, ttlSeconds, bypassCache, loader) {
    if (!bypassCache && this.redis) {
      try {
        const cached = await this.redis.get(key);
        if (cached !== null) {
          return JSON.parse(cached);
        }
      } catch (err) {
        // Degrade gracefully to Postgres if cache read fails
        logger.warn({ err, key }, 'Redis cache read failed, falling back to database');
      }
    }

    const value = await loader();
    if (value !== null && value !== undefined && !bypassCache && this.redis) {
      try {
        await this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
      } catch (err) {
        logger.warn({ err, key }, 'Redis cache write failed');
      }
    }

    return value;
  }

  async #safeDel(...keys) {
    if (!this.redis || keys.length === 0) return;
    try {
      await this.redis.del(...keys);
    } catch (err) {
      logger.warn({ err, keys }, 'Redis cache invalidation failed');
    }
  }
}

