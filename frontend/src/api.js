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
    const msg = data?.error?.message || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    err.details = data?.error?.details;
    throw err;
  }
  return data;
}

export const api = {
  register: (payload) => request('/auth/register', { method: 'POST', body: payload }),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload }),
  listEvents: () => request('/events'),
  getEvent: (eventId) => request(`/events/${eventId}`),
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
};

