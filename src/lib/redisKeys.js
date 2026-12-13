/**
 * Centralized Redis key builders so API, workers, and Lua scripts share exact key formats.
 */
export const redisKeys = {
  eventsList: () => 'cache:events:list',
  eventDetail: (eventId) => `cache:event:${eventId}`,
  showDetail: (showId) => `cache:show:${showId}`,
  showLayout: (showId) => `cache:show:${showId}:layout`,
  showBookedSeats: (showId) => `cache:show:${showId}:booked_seats`,

  seatLock: (showId, seatId) => `seat_lock:${showId}:${seatId}`,
  hold: (holdId) => `hold:${holdId}`,
  idempotency: (userId, key) => `idem:${userId}:${key}`,

  rateLimitIp: (bucket, ip) => `rl:ip:${bucket}:${ip}`,
  rateLimitUser: (bucket, userId) => `rl:user:${bucket}:${userId}`,

  waitingRoomQueue: (showId) => `wr:queue:${showId}`,
  waitingRoomEnabled: (showId) => `wr:enabled:${showId}`,
  waitingRoomActiveShows: () => 'wr:active_shows',
  waitingRoomToken: (showId, userId) => `wr:token:${showId}:${userId}`,
};

