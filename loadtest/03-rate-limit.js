import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const rateLimitedCount = new Counter('rate_limited_429');

export const options = {
  vus: 1,
  iterations: 35,
};

export function setup() {
  const eventsRes = http.get(`${BASE_URL}/events`);
  const events = eventsRes.json('events') || [];
  const detailRes = http.get(`${BASE_URL}/events/${events[0].id}`);
  const shows = detailRes.json('event.shows') || [];
  const showId = shows[0].id;
  const seatRes = http.get(`${BASE_URL}/shows/${showId}/seats`);
  const seatId = seatRes.json('seats[0].id');

  const loginRes = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email: 'user1@seatsurge.local', password: 'Password123!' }),
    { headers: { 'Content-Type': 'application/json' } }
  );

  return { showId, seatId, token: loginRes.json('token') };
}

export default function (data) {
  const res = http.post(
    `${BASE_URL}/shows/${data.showId}/holds`,
    JSON.stringify({ seatIds: [data.seatId] }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data.token}`,
      },
    }
  );

  if (res.status === 429) {
    rateLimitedCount.add(1);
    check(res, {
      'has Retry-After header': (r) => Boolean(r.headers['Retry-After'] || r.headers['retry-after']),
    });
  }
}
