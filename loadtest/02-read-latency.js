import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';

export const options = {
  scenarios: {
    cached_reads: {
      executor: 'constant-vus',
      vus: 50,
      duration: '15s',
      exec: 'readCached',
    },
    uncached_reads: {
      executor: 'constant-vus',
      vus: 50,
      duration: '15s',
      startTime: '17s',
      exec: 'readUncached',
    },
  },
  thresholds: {
    'http_req_duration{mode:cached}': ['p(95)<50'],
    'http_req_duration{mode:uncached}': ['p(95)<250'],
  },
};

export function setup() {
  const eventsRes = http.get(`${BASE_URL}/events`);
  const events = eventsRes.json('events') || [];
  const detailRes = http.get(`${BASE_URL}/events/${events[0].id}`);
  const shows = detailRes.json('event.shows') || [];
  return { showId: shows[0].id };
}

export function readCached(data) {
  const res = http.get(`${BASE_URL}/shows/${data.showId}/seats`, {
    headers: { 'X-Forwarded-For': `10.2.0.${(__VU % 250) + 1}` },
    tags: { mode: 'cached' },
  });
  check(res, { 'cached 200': (r) => r.status === 200 });
}

export function readUncached(data) {
  const res = http.get(`${BASE_URL}/shows/${data.showId}/seats?noCache=1`, {
    headers: { 'X-Forwarded-For': `10.2.1.${(__VU % 250) + 1}` },
    tags: { mode: 'uncached' },
  });
  check(res, { 'uncached 200': (r) => r.status === 200 });
}
