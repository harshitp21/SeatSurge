import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const servedByInstance = new Counter('served_requests');

/**
 * Resilience test:
 * Run `docker compose stop api-2` halfway through this 45s run and confirm
 * Nginx fails over cleanly to api-1 and api-3 with zero 5xx responses.
 */
export const options = {
  vus: 20,
  duration: '45s',
  thresholds: {
    http_req_failed: ['rate==0'],
  },
};

export function setup() {
  const eventsRes = http.get(`${BASE_URL}/events`);
  const events = eventsRes.json('events') || [];
  const detailRes = http.get(`${BASE_URL}/events/${events[0].id}`);
  const shows = detailRes.json('event.shows') || [];
  return { showId: shows[0].id };
}

export default function (data) {
  const res = http.get(`${BASE_URL}/shows/${data.showId}/seats`, {
    headers: { 'X-Forwarded-For': `10.4.0.${(__VU % 250) + 1}` },
  });
  const instance = res.headers['X-Instance-Id'] || res.headers['x-instance-id'] || 'unknown';
  servedByInstance.add(1, { instance });

  check(res, {
    'status is 200': (r) => r.status === 200,
  });
  sleep(0.1);
}
