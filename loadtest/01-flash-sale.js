import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';

const holdSuccess = new Counter('hold_success');
const holdConflict = new Counter('hold_conflict');
const rateLimited = new Counter('rate_limited_429');
const serverErrors = new Counter('server_errors_5xx');
const bookingAccepted = new Counter('booking_accepted');

export const options = {
  setupTimeout: '180s',
  scenarios: {
    flash_sale: {
      executor: 'shared-iterations',
      vus: Number(__ENV.VUS || 500),
      iterations: Number(__ENV.ITERATIONS || 5000),
      maxDuration: '3m',
    },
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

  // Login seeded users in batches across the 3 API replicas so setup completes quickly.
  const tokenPoolSize = Number(__ENV.TOKEN_POOL_SIZE || 1000);
  const tokens = [];
  const batchSize = 50;
  for (let start = 1; start <= tokenPoolSize; start += batchSize) {
    const reqs = [];
    const end = Math.min(tokenPoolSize, start + batchSize - 1);
    for (let i = start; i <= end; i += 1) {
      reqs.push([
        'POST',
        `${BASE_URL}/auth/login`,
        JSON.stringify({
          email: `user${i}@seatsurge.local`,
          password: 'Password123!',
        }),
        {
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `10.1.${Math.floor(i / 250)}.${(i % 250) + 1}`,
          },
        },
      ]);
    }
    const responses = http.batch(reqs);
    for (const loginRes of responses) {
      if (loginRes.status === 200) {
        tokens.push(loginRes.json('token'));
      }
    }
  }

  if (tokens.length === 0) {
    throw new Error('Failed to authenticate any seeded users during setup');
  }

  return { showId, seatIds: seats.map((s) => s.id), tokens };
}

export default function (data) {
  const token = data.tokens[((__VU - 1) * 7 + __ITER) % data.tokens.length];
  const simulatedIp = `10.${((__VU >> 16) & 250) + 1}.${(__VU >> 8) & 255}.${(__VU % 250) + 1}`;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    'X-Forwarded-For': simulatedIp,
  };

  // Fetch current seat map and pick an available seat (or fall back to a random seat to force contention)
  const mapRes = http.get(`${BASE_URL}/shows/${data.showId}/seats`, {
    headers: { 'X-Forwarded-For': simulatedIp },
    tags: { endpoint: 'seats' },
  });
  if (mapRes.status === 429) rateLimited.add(1);
  if (mapRes.status >= 500) serverErrors.add(1);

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
    } else if (bookingRes.status === 429) {
      rateLimited.add(1);
    } else if (bookingRes.status >= 500) {
      serverErrors.add(1);
    }
  } else if (holdRes.status === 409) {
    holdConflict.add(1);
  } else if (holdRes.status === 429) {
    rateLimited.add(1);
  } else if (holdRes.status >= 500) {
    serverErrors.add(1);
  }

  sleep(0.05);
}
