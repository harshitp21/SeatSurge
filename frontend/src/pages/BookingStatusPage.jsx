import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDateIN, formatINR } from '../utils/format.js';
import './BookingStatusPage.css';

export default function BookingStatusPage() {
  const { bookingId } = useParams();
  const { token } = useAuth();
  const location = useLocation();

  const [booking, setBooking] = useState(null);
  const [show, setShow] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    let pollTimer = null;

    async function fetchState() {
      try {
        const res = await api.getBooking(bookingId, token);
        if (!active) return;
        const b = res.booking;
        setBooking(b);
        setError('');

        if (b?.showId) {
          api
            .getShow(b.showId)
            .then((sRes) => {
              if (active) setShow(sRes.show);
            })
            .catch(() => {});
        }

        if (b?.status === 'PENDING') {
          pollTimer = setTimeout(fetchState, 1500);
        }
      } catch (err) {
        if (active) {
          setError(err.message);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    fetchState();

    return () => {
      active = false;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [bookingId, token]);

  if (!token) {
    return (
      <section className="booking-status-wrap">
        <h1>Booking status</h1>
        <p>Sign in to view this booking.</p>
        <Link to="/login" state={{ from: location.pathname }}>
          Sign in
        </Link>
      </section>
    );
  }

  if (loading) {
    return <p className="loading-text">Loading...</p>;
  }

  if (error) {
    return (
      <section className="booking-status-wrap">
        <h1>Booking status</h1>
        <div className="notice-error" role="alert">{error}</div>
        <Link to="/bookings">My bookings</Link>
      </section>
    );
  }

  if (!booking) {
    return (
      <section className="booking-status-wrap">
        <h1>Booking status</h1>
        <p className="empty-text">Booking not found.</p>
        <Link to="/events">Browse events</Link>
      </section>
    );
  }

  const seatLabels = (booking.seats || [])
    .map((s) => `${s.rowLabel}${s.seatNumber}`)
    .join(', ');

  return (
    <section className="booking-status-wrap">
      <h1>Booking status</h1>

      {booking.status === 'PENDING' && (
        <div className="status-panel" role="status">
          <p>Processing payment and confirming your seats...</p>
          <p className="mono muted" style={{ fontSize: 12, marginBottom: 0 }}>
            Booking ID: {booking.id}
          </p>
        </div>
      )}

      {booking.status === 'CONFIRMED' && (
        <div className="ticket-box">
          <div className="ticket-header">
            <h2 style={{ margin: 0 }}>{show?.event?.title || 'Ticket'}</h2>
            <span className="ticket-status-ok">CONFIRMED</span>
          </div>

          {show && (
            <>
              <div className="ticket-row">
                <span className="ticket-label">Date</span>
                <span className="ticket-value mono">{formatDateIN(show.startsAt)}</span>
              </div>
              <div className="ticket-row">
                <span className="ticket-label">Venue</span>
                <span className="ticket-value">
                  {show.venue.name}, {show.venue.city}
                </span>
              </div>
            </>
          )}

          <div className="ticket-row">
            <span className="ticket-label">Seats</span>
            <span className="ticket-value mono">{seatLabels || '—'}</span>
          </div>

          <div className="ticket-row">
            <span className="ticket-label">Total paid</span>
            <span className="ticket-value mono">{formatINR(booking.totalAmount)}</span>
          </div>

          {booking.payment?.providerRef && (
            <div className="ticket-row">
              <span className="ticket-label">Payment ref</span>
              <span className="ticket-value mono">{booking.payment.providerRef}</span>
            </div>
          )}

          <div className="ticket-id">Booking ID: {booking.id}</div>
        </div>
      )}

      {(booking.status === 'FAILED' || booking.status === 'EXPIRED') && (
        <div className="notice-error" role="alert">
          <p style={{ marginBottom: 8 }}>
            Payment could not be completed ({booking.status}). Your seats were released.
          </p>
          <Link to={`/shows/${booking.showId}`}>Try again</Link>
        </div>
      )}

      {booking.status === 'CANCELLED' && (
        <div className="status-panel">
          <p style={{ marginBottom: 8 }}>
            This booking was cancelled and the seats were released.
          </p>
          <p className="mono muted" style={{ fontSize: 12, marginBottom: 0 }}>
            Booking ID: {booking.id}
          </p>
        </div>
      )}

      <div className="status-links">
        <Link to="/bookings">My bookings</Link>
        <Link to="/events">Browse events</Link>
      </div>
    </section>
  );
}
