import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';

const holdSuccess = new Counter('hold_success');
const holdConflict = new Counter('hold_conflict');
const bookingAccepted = new Counter('booking_accepted');

export const options = {
  scenarios: {
    flash_sale: {
      executor: 'shared-iterations',
      vus: Number(__ENV.VUS || 500),
      iterations: Number(__ENV.ITERATIONS || 5000),
      maxDuration: '3m',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
  },
};

export function setup() {
  const eventsRes = http.get(`${BASE_URL}/events`);
  check(eventsRes, { 'events listed': (r) => r.status === 200 });
  const events = eventsRes.json('events') || [];
  if (events.length === 0) {
    throw new Error('No seeded events found. Run `npm run seed` first.');
  }

  const eventDetailRes = http.get(`${BASE_URL}/events/${events[0].id}`);
  const shows = eventDetailRes.json('event.shows') || [];
  if (shows.length === 0) {
    throw new Error('No seeded show found for event.');
  }
  const showId = shows[0].id;

  const seatMapRes = http.get(`${BASE_URL}/shows/${showId}/seats`);
  const seats = seatMapRes.json('seats') || [];

  // Login a pool of seeded users once in setup so VUs hammer hold/checkout directly.
  const tokenPoolSize = Number(__ENV.TOKEN_POOL_SIZE || 200);
  const tokens = [];
  for (let i = 1; i <= tokenPoolSize; i += 1) {
    const loginRes = http.post(
      `${BASE_URL}/auth/login`,
      JSON.stringify({
        email: `user${i}@seatsurge.local`,
        password: 'Password123!',
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
    if (loginRes.status === 200) {
      tokens.push(loginRes.json('token'));
    }
  }

  return { showId, seatIds: seats.map((s) => s.id), tokens };
}

export default function (data) {
  const token = data.tokens[(__VU + __ITER) % data.tokens.length];
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  // Fetch current seat map and pick an available seat (or fall back to a random seat to force contention)
  const mapRes = http.get(`${BASE_URL}/shows/${data.showId}/seats`);
  const available = (mapRes.json('seats') || []).filter((s) => s.status === 'AVAILABLE');
  const targetSeatId =
    available.length > 0
      ? available[Math.floor(Math.random() * available.length)].id
      : data.seatIds[Math.floor(Math.random() * data.seatIds.length)];

  const holdRes = http.post(
    `${BASE_URL}/shows/${data.showId}/holds`,
    JSON.stringify({ seatIds: [targetSeatId] }),
    { headers, tags: { endpoint: 'holds' } }
  );

  if (holdRes.status === 201) {
    holdSuccess.add(1);
    const holdId = holdRes.json('holdId');

    const bookingRes = http.post(
      `${BASE_URL}/bookings`,
      JSON.stringify({ holdId }),
      {
        headers: {
          ...headers,
          'Idempotency-Key': `k6-${__VU}-${__ITER}-${holdId}`,
        },
        tags: { endpoint: 'bookings' },
      }
    );

    if (bookingRes.status === 202) {
      bookingAccepted.add(1);
    }
  } else if (holdRes.status === 409) {
    holdConflict.add(1);
  }

  sleep(0.05);
}
