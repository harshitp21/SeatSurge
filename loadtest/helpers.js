import http from 'k6/http';
import { check } from 'k6';

/**
 * Resolves the target show for load tests:
 * - If SHOW_ID is passed via `-e SHOW_ID=<uuid>`, uses that show directly.
 * - Otherwise inspects seeded shows and selects the one whose venue has exactly 100 seats.
 */
export function resolveTargetShow(baseUrl, showIdEnv) {
  if (showIdEnv) {
    const seatMapRes = http.get(`${baseUrl}/shows/${showIdEnv}/seats`);
    check(seatMapRes, { 'target show loaded': (r) => r.status === 200 });
    if (seatMapRes.status !== 200) {
      throw new Error(`Show ${showIdEnv} returned HTTP ${seatMapRes.status}`);
    }
    const seats = seatMapRes.json('seats') || [];
    return { showId: showIdEnv, seats };
  }

  const eventsRes = http.get(`${baseUrl}/events`);
  check(eventsRes, { 'events listed': (r) => r.status === 200 });
  const events = eventsRes.json('events') || [];
  if (events.length === 0) {
    throw new Error('No seeded events found. Run `npm run seed` first.');
  }

  for (const evt of events) {
    const eventDetailRes = http.get(`${baseUrl}/events/${evt.id}`);
    const shows = eventDetailRes.json('event.shows') || [];
    for (const show of shows) {
      const seatMapRes = http.get(`${baseUrl}/shows/${show.id}/seats`);
      if (seatMapRes.status !== 200) continue;
      const seats = seatMapRes.json('seats') || [];
      if (seats.length === 100) {
        return { showId: show.id, seats };
      }
    }
  }

  throw new Error('No 100-seat show found. Run `npm run seed` or pass `-e SHOW_ID=<uuid>`.');
}
