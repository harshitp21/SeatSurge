import React, { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

function formatCountdown(expiresAt) {
  if (!expiresAt) return '00:00';
  const diffSec = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  const mins = String(Math.floor(diffSec / 60)).padStart(2, '0');
  const secs = String(diffSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('ss_token') || '');
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem('ss_user');
    return raw ? JSON.parse(raw) : null;
  });

  const [email, setEmail] = useState('user1@seatsurge.local');
  const [password, setPassword] = useState('Password123!');
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const [events, setEvents] = useState([]);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [selectedShowId, setSelectedShowId] = useState('');
  const [seatMap, setSeatMap] = useState(null);
  const [selectedSeatIds, setSelectedSeatIds] = useState([]);

  const [queueState, setQueueState] = useState(null);
  const [activeHold, setActiveHold] = useState(null);
  const [countdown, setCountdown] = useState('00:00');
  const [activeBooking, setActiveBooking] = useState(null);
  const [bookingHistory, setBookingHistory] = useState([]);

  useEffect(() => {
    api.listEvents().then((res) => setEvents(res.events || [])).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!token) return;
    api.listBookings(token).then((res) => setBookingHistory(res.bookings || [])).catch(() => {});
  }, [token]);

  // 5-minute countdown tick for active hold
  useEffect(() => {
    if (!activeHold?.expiresAt) return undefined;
    setCountdown(formatCountdown(activeHold.expiresAt));
    const timer = setInterval(() => {
      const formatted = formatCountdown(activeHold.expiresAt);
      setCountdown(formatted);
      if (formatted === '00:00') {
        setActiveHold(null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeHold]);

  // Poll booking status while PENDING
  useEffect(() => {
    if (!activeBooking || activeBooking.status !== 'PENDING' || !token) return undefined;
    const timer = setInterval(async () => {
      try {
        const res = await api.getBooking(activeBooking.id, token);
        setActiveBooking(res.booking);
        if (res.booking.status !== 'PENDING') {
          if (selectedShowId) {
            const updatedMap = await api.getShowSeats(selectedShowId);
            setSeatMap(updatedMap);
          }
          const hist = await api.listBookings(token);
          setBookingHistory(hist.bookings || []);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [activeBooking, token, selectedShowId]);

  const seatsByRow = useMemo(() => {
    if (!seatMap?.seats) return [];
    const map = new Map();
    for (const seat of seatMap.seats) {
      if (!map.has(seat.rowLabel)) map.set(seat.rowLabel, []);
      map.get(seat.rowLabel).push(seat);
    }
    return [...map.entries()];
  }, [seatMap]);

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await api.login({ email, password });
      setToken(res.token);
      setUser(res.user);
      localStorage.setItem('ss_token', res.token);
      localStorage.setItem('ss_user', JSON.stringify(res.user));
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRegister() {
    setError('');
    try {
      const res = await api.register({ name: name || 'New User', email, password });
      setToken(res.token);
      setUser(res.user);
      localStorage.setItem('ss_token', res.token);
      localStorage.setItem('ss_user', JSON.stringify(res.user));
    } catch (err) {
      setError(err.message);
    }
  }

  function handleLogout() {
    setToken('');
    setUser(null);
    setActiveHold(null);
    setActiveBooking(null);
    localStorage.removeItem('ss_token');
    localStorage.removeItem('ss_user');
  }

  async function openEvent(eventId) {
    setError('');
    try {
      const res = await api.getEvent(eventId);
      setSelectedEvent(res.event);
      if (res.event.shows?.length > 0) {
        await loadShowSeats(res.event.shows[0].id);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadShowSeats(showId) {
    setError('');
    setSelectedShowId(showId);
    setSelectedSeatIds([]);
    try {
      const res = await api.getShowSeats(showId);
      setSeatMap(res);
      if (token) {
        const q = await api.queueStatus(showId, token).catch(() => null);
        setQueueState(q);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  function toggleSeat(seat) {
    if (seat.status !== 'AVAILABLE') return;
    setSelectedSeatIds((prev) => {
      if (prev.includes(seat.id)) return prev.filter((id) => id !== seat.id);
      if (prev.length >= 6) return prev;
      return [...prev, seat.id];
    });
  }

  async function handleJoinQueue() {
    setError('');
    try {
      const res = await api.joinQueue(selectedShowId, token);
      setQueueState(res);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCheckQueue() {
    setError('');
    try {
      const res = await api.queueStatus(selectedShowId, token);
      setQueueState(res);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleHoldSeats() {
    setError('');
    try {
      const hold = await api.createHold(
        selectedShowId,
        selectedSeatIds,
        token,
        queueState?.admissionToken || null
      );
      setActiveHold(hold);
      setSelectedSeatIds([]);
      await loadShowSeats(selectedShowId);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleReleaseHold() {
    if (!activeHold) return;
    setError('');
    try {
      await api.releaseHold(activeHold.holdId, token);
      setActiveHold(null);
      await loadShowSeats(selectedShowId);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCheckout() {
    if (!activeHold) return;
    setError('');
    try {
      const idemKey = crypto.randomUUID();
      const res = await api.checkout(activeHold.holdId, token, idemKey);
      const detail = await api.getBooking(res.bookingId, token);
      setActiveBooking(detail.booking);
      setActiveHold(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCancelBooking(bookingId) {
    setError('');
    try {
      await api.cancelBooking(bookingId, token);
      const detail = await api.getBooking(bookingId, token);
      setActiveBooking(detail.booking);
      const hist = await api.listBookings(token);
      setBookingHistory(hist.bookings || []);
      if (selectedShowId) await loadShowSeats(selectedShowId);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="container">
      <h1>SeatSurge</h1>
      {error && <div className="error">{error}</div>}

      <div className="card">
        {user ? (
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span>
              Signed in as <strong>{user.email}</strong> ({user.role})
            </span>
            <button className="secondary" onClick={handleLogout}>
              Logout
            </button>
          </div>
        ) : (
          <form onSubmit={handleLogin} className="row">
            <input
              placeholder="Name (for register)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button type="submit">Login</button>
            <button type="button" className="secondary" onClick={handleRegister}>
              Register
            </button>
          </form>
        )}
      </div>

      <div className="card">
        <h2>Events</h2>
        <div className="row">
          {events.map((evt) => (
            <button key={evt.id} onClick={() => openEvent(evt.id)}>
              {evt.title}
            </button>
          ))}
        </div>

        {selectedEvent && (
          <div style={{ marginTop: 12 }}>
            <div className="muted">{selectedEvent.description}</div>
            <div className="row" style={{ marginTop: 8 }}>
              {(selectedEvent.shows || []).map((show) => (
                <button
                  key={show.id}
                  className={selectedShowId === show.id ? '' : 'secondary'}
                  onClick={() => loadShowSeats(show.id)}
                >
                  Show: {new Date(show.startsAt).toLocaleString()} ({show.status})
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {seatMap && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>
              Seat Map — {seatMap.show.venue.name} ({seatMap.summary.available}/{seatMap.summary.total}{' '}
              available)
            </h2>
            <button className="secondary" onClick={() => loadShowSeats(selectedShowId)}>
              Refresh
            </button>
          </div>

          {token && queueState && queueState.status !== 'BYPASS' && (
            <div className="row" style={{ marginBottom: 10 }}>
              <span>Waiting Room: <strong>{queueState.status}</strong></span>
              {queueState.position && <span>Position #{queueState.position}</span>}
              {queueState.admissionToken && <span>Admitted</span>}
              <button className="secondary" onClick={handleJoinQueue}>
                Join Queue
              </button>
              <button className="secondary" onClick={handleCheckQueue}>
                Check Status
              </button>
            </div>
          )}

          <div className="legend">
            <span><i className="swatch seat-AVAILABLE" />Available</span>
            <span><i className="swatch seat-SELECTED" />Selected</span>
            <span><i className="swatch seat-HELD" />Held</span>
            <span><i className="swatch seat-BOOKED" />Booked</span>
          </div>

          {seatsByRow.map(([rowLabel, seats]) => (
            <div key={rowLabel} className="seat-row">
              <span className="row-label">{rowLabel}</span>
              {seats.map((seat) => {
                const isSelected = selectedSeatIds.includes(seat.id);
                const cls = isSelected ? 'seat seat-SELECTED' : `seat seat-${seat.status}`;
                return (
                  <button
                    key={seat.id}
                    type="button"
                    className={cls}
                    disabled={seat.status !== 'AVAILABLE'}
                    title={`${rowLabel}${seat.seatNumber} (${seat.category}) - ${(seat.basePrice / 100).toFixed(2)}`}
                    onClick={() => toggleSeat(seat)}
                  >
                    {seat.seatNumber}
                  </button>
                );
              })}
            </div>
          ))}

          <div className="row" style={{ marginTop: 12 }}>
            <button
              disabled={!token || selectedSeatIds.length === 0}
              onClick={handleHoldSeats}
            >
              Hold Selected ({selectedSeatIds.length}/6)
            </button>
          </div>
        </div>
      )}

      {activeHold && (
        <div className="card">
          <h2>Active Hold</h2>
          <p>
            Hold ID: <code>{activeHold.holdId}</code> | Seats: {activeHold.seatIds.length} | Total:{' '}
            {(activeHold.totalAmount / 100).toFixed(2)} | Expires in:{' '}
            <strong>{countdown}</strong>
          </p>
          <div className="row">
            <button onClick={handleCheckout}>Checkout (Confirm & Pay)</button>
            <button className="secondary" onClick={handleReleaseHold}>
              Release Hold
            </button>
          </div>
        </div>
      )}

      {activeBooking && (
        <div className="card">
          <h2>Booking Status</h2>
          <p>
            Booking ID: <code>{activeBooking.id}</code> — Status:{' '}
            <strong>{activeBooking.status}</strong>
          </p>
          {activeBooking.payment && (
            <p className="muted">
              Payment: {activeBooking.payment.status} ({activeBooking.payment.providerRef})
            </p>
          )}
          {activeBooking.status === 'CONFIRMED' && (
            <button className="danger" onClick={() => handleCancelBooking(activeBooking.id)}>
              Cancel Booking
            </button>
          )}
        </div>
      )}

      {token && bookingHistory.length > 0 && (
        <div className="card">
          <h2>My Bookings</h2>
          <ul>
            {bookingHistory.map((b) => (
              <li key={b.id}>
                <code>{b.id.slice(0, 8)}</code> — {b.eventTitle} — <strong>{b.status}</strong> (
                {(b.totalAmount / 100).toFixed(2)})
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

