const BASE = import.meta.env.VITE_API_BASE_URL || '';

async function request(path, { method = 'GET', token = null, body = null, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const retryAfterHeader = res.headers.get('retry-after');
    const retryAfterSeconds =
      data?.error?.retryAfterSeconds ||
      (retryAfterHeader ? Number(retryAfterHeader) : null);

    let message = data?.error?.message || `Request failed (${res.status})`;
    if (res.status === 429) {
      const waitSec = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? Math.ceil(retryAfterSeconds)
        : 5;
      message = `Too many requests. Try again in ${waitSec} seconds`;
    }

    const err = new Error(message);
    err.status = res.status;
    err.code = data?.error?.code;
    err.details = data?.error?.details;
    err.retryAfterSeconds = retryAfterSeconds;
    throw err;
  }
  return data;
}

export const api = {
  register: (payload) => request('/auth/register', { method: 'POST', body: payload }),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload }),
  me: (token) => request('/auth/me', { token }),
  listEvents: () => request('/events'),
  getEvent: (eventId) => request(`/events/${eventId}`),
  getShow: (showId) => request(`/shows/${showId}`),
  getShowSeats: (showId) => request(`/shows/${showId}/seats`),
  joinQueue: (showId, token) => request(`/shows/${showId}/queue/join`, { method: 'POST', token }),
  queueStatus: (showId, token) => request(`/shows/${showId}/queue/status`, { token }),
  createHold: (showId, seatIds, token, admissionToken) =>
    request(`/shows/${showId}/holds`, {
      method: 'POST',
      token,
      body: { seatIds },
      headers: admissionToken ? { 'X-Admission-Token': admissionToken } : {},
    }),
  releaseHold: (holdId, token) => request(`/holds/${holdId}`, { method: 'DELETE', token }),
  checkout: (holdId, token, idempotencyKey) =>
    request('/bookings', {
      method: 'POST',
      token,
      body: { holdId },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  getBooking: (bookingId, token) => request(`/bookings/${bookingId}`, { token }),
  listBookings: (token) => request('/bookings', { token }),
  cancelBooking: (bookingId, token) =>
    request(`/bookings/${bookingId}/cancel`, { method: 'POST', token }),
  adminListVenues: (token) => request('/admin/venues', { token }),
  adminCreateVenue: (payload, token) =>
    request('/admin/venues', { method: 'POST', token, body: payload }),
  adminCreateEvent: (payload, token) =>
    request('/admin/events', { method: 'POST', token, body: payload }),
  adminCreateShow: (payload, token) =>
    request('/admin/shows', { method: 'POST', token, body: payload }),
  adminConfigureWaitingRoom: (showId, payload, token) =>
    request(`/admin/shows/${showId}/waiting-room`, { method: 'POST', token, body: payload }),
};
