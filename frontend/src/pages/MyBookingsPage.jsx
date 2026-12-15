import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDateIN, formatINR } from '../utils/format.js';
import './MyBookingsPage.css';

export default function MyBookingsPage() {
  const { token } = useAuth();
  const location = useLocation();

  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmingId, setConfirmingId] = useState('');
  const [cancellingId, setCancellingId] = useState('');

  const loadBookings = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const res = await api.listBookings(token);
      setBookings(res.bookings || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    setLoading(true);
    setError('');
    loadBookings();
  }, [loadBookings]);

  async function handleConfirmCancel(bookingId) {
    setCancellingId(bookingId);
    setError('');
    setNotice('');
    try {
      await api.cancelBooking(bookingId, token);
      setConfirmingId('');
      setNotice('Booking cancelled and seats released.');
      await loadBookings();
    } catch (err) {
      setError(err.message);
    } finally {
      setCancellingId('');
    }
  }

  if (!token) {
    return (
      <section>
        <h1>My bookings</h1>
        <p>Sign in to view your bookings.</p>
        <Link to="/login" state={{ from: location.pathname }}>
          Sign in
        </Link>
      </section>
    );
  }

  return (
    <section>
      <h1>My bookings</h1>

      {error && (
        <div className="notice-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice-ok" role="status">
          {notice}
        </div>
      )}

      {loading ? (
        <p className="loading-text">Loading...</p>
      ) : bookings.length === 0 ? (
        <p className="empty-text">
          You have no bookings yet. <Link to="/events">Browse events</Link>.
        </p>
      ) : (
        <div className="bookings-table-wrap">
          <table className="bookings-table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Show date</th>
                <th>Total</th>
                <th>Booking ID</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => {
                const canCancel =
                  b.status === 'CONFIRMED' &&
                  (!b.showStartsAt || new Date(b.showStartsAt).getTime() > Date.now());
                const statusClass = `bookings-status is-${b.status.toLowerCase()}`;

                return (
                  <tr key={b.id}>
                    <td>
                      <Link to={`/bookings/${b.id}`}>{b.eventTitle || 'Show booking'}</Link>
                    </td>
                    <td className="mono" style={{ fontSize: 13 }}>
                      {b.showStartsAt ? formatDateIN(b.showStartsAt) : '—'}
                    </td>
                    <td className="mono">{formatINR(b.totalAmount)}</td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {b.id.slice(0, 8)}
                    </td>
                    <td>
                      <span className={statusClass}>{b.status}</span>
                    </td>
                    <td>
                      {canCancel ? (
                        confirmingId === b.id ? (
                          <span className="inline-confirm">
                            <span>Cancel?</span>
                            <button
                              type="button"
                              className="btn btn-small"
                              disabled={cancellingId === b.id}
                              onClick={() => handleConfirmCancel(b.id)}
                            >
                              {cancellingId === b.id ? 'Cancelling...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              className="btn-link"
                              disabled={cancellingId === b.id}
                              onClick={() => setConfirmingId('')}
                            >
                              Keep
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-small"
                            onClick={() => {
                              setConfirmingId(b.id);
                              setError('');
                              setNotice('');
                            }}
                          >
                            Cancel
                          </button>
                        )
                      ) : (
                        <Link to={`/bookings/${b.id}`}>View</Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
