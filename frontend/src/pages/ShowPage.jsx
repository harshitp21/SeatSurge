import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDateIN, formatINR } from '../utils/format.js';
import './ShowPage.css';

function formatCountdown(expiresAt) {
  if (!expiresAt) return '0:00';
  const remaining = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  const mins = Math.floor(remaining / 60);
  const secs = String(remaining % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function formatSeatNames(seatIds, seatById) {
  const names = seatIds.map((id) => {
    const s = seatById.get(id);
    return s ? `${s.rowLabel}${s.seatNumber}` : id.slice(0, 6);
  });
  if (names.length <= 1) return names[0] || '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export default function ShowPage() {
  const { showId } = useParams();
  const { token } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const holdStorageKey = `ss_hold_${showId}`;
  const admissionStorageKey = `ss_admission_${showId}`;

  const [seatMap, setSeatMap] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [busyAction, setBusyAction] = useState('');

  const [activeHold, setActiveHold] = useState(() => {
    try {
      const raw = sessionStorage.getItem(holdStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed?.expiresAt && new Date(parsed.expiresAt).getTime() > Date.now()) {
        return parsed;
      }
      sessionStorage.removeItem(holdStorageKey);
      return null;
    } catch {
      return null;
    }
  });
  const [countdown, setCountdown] = useState(() =>
    activeHold ? formatCountdown(activeHold.expiresAt) : '0:00'
  );

  // One Idempotency-Key per checkout attempt; reused on retry for the same hold.
  const checkoutIdemKeyRef = useRef('');

  const loadSeats = useCallback(async () => {
    try {
      const data = await api.getShowSeats(showId);
      setSeatMap(data);
      return data;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [showId]);

  useEffect(() => {
    setLoading(true);
    setError('');
    loadSeats();
  }, [loadSeats]);

  // Check waiting room gate when authenticated
  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    api
      .queueStatus(showId, token)
      .then((res) => {
        if (!active) return;
        if (res.status === 'ADMITTED' && res.admissionToken) {
          sessionStorage.setItem(admissionStorageKey, res.admissionToken);
        } else if (res.status === 'QUEUED' || res.status === 'NOT_IN_QUEUE') {
          navigate(`/shows/${showId}/queue`, { replace: true });
        }
      })
      .catch(() => {
        // Do not block viewing if queue check fails transiently
      });
    return () => {
      active = false;
    };
  }, [token, showId, admissionStorageKey, navigate]);

  // Countdown based on server expiresAt
  useEffect(() => {
    if (!activeHold?.expiresAt) return undefined;

    const tick = () => {
      const msLeft = new Date(activeHold.expiresAt).getTime() - Date.now();
      if (msLeft <= 0) {
        sessionStorage.removeItem(holdStorageKey);
        checkoutIdemKeyRef.current = '';
        setActiveHold(null);
        setSelectedIds([]);
        setCountdown('0:00');
        setNotice('Your seat hold expired. Pick seats again.');
        loadSeats();
        return false;
      }
      setCountdown(formatCountdown(activeHold.expiresAt));
      return true;
    };

    if (!tick()) return undefined;
    const timer = setInterval(() => {
      if (!tick()) {
        clearInterval(timer);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeHold, holdStorageKey, loadSeats]);

  const seatById = useMemo(() => {
    const map = new Map();
    for (const s of seatMap?.seats || []) {
      map.set(s.id, s);
    }
    return map;
  }, [seatMap]);

  const rows = useMemo(() => {
    const grouped = new Map();
    for (const seat of seatMap?.seats || []) {
      if (!grouped.has(seat.rowLabel)) grouped.set(seat.rowLabel, []);
      grouped.get(seat.rowLabel).push(seat);
    }
    return [...grouped.entries()];
  }, [seatMap]);

  const selectedSeats = useMemo(
    () => selectedIds.map((id) => seatById.get(id)).filter(Boolean),
    [selectedIds, seatById]
  );

  const selectedTotal = useMemo(
    () => selectedSeats.reduce((sum, s) => sum + s.basePrice, 0),
    [selectedSeats]
  );

  function toggleSeat(seat) {
    if (activeHold) return;
    if (seat.status !== 'AVAILABLE') return;
    setError('');
    setNotice('');
    setSelectedIds((prev) => {
      if (prev.includes(seat.id)) {
        return prev.filter((id) => id !== seat.id);
      }
      if (prev.length >= 6) {
        setNotice('You can hold up to 6 seats at a time.');
        return prev;
      }
      return [...prev, seat.id];
    });
  }

  async function handleHoldSeats() {
    if (!token) {
      navigate('/login', { state: { from: location.pathname } });
      return;
    }
    if (selectedIds.length === 0) return;

    setBusyAction('hold');
    setError('');
    setNotice('');

    try {
      const admissionToken = sessionStorage.getItem(admissionStorageKey) || null;
      const hold = await api.createHold(showId, selectedIds, token, admissionToken);
      const holdRecord = {
        ...hold,
        seats: selectedSeats,
      };
      checkoutIdemKeyRef.current = crypto.randomUUID();
      sessionStorage.setItem(holdStorageKey, JSON.stringify(holdRecord));
      setActiveHold(holdRecord);
      setSelectedIds([]);
      await loadSeats();
    } catch (err) {
      if (err.status === 409) {
        const unavailable = err.details?.unavailableSeatIds || [];
        if (unavailable.length > 0) {
          const names = formatSeatNames(unavailable, seatById);
          setError(
            `${names} ${unavailable.length === 1 ? 'was' : 'were'} just taken. Pick other seats.`
          );
          setSelectedIds((prev) => prev.filter((id) => !unavailable.includes(id)));
        } else {
          setError(err.message);
        }
        await loadSeats();
      } else if (err.status === 403 && err.message.toLowerCase().includes('waiting room')) {
        navigate(`/shows/${showId}/queue`);
      } else {
        setError(err.message);
      }
    } finally {
      setBusyAction('');
    }
  }

  async function handleReleaseHold() {
    if (!activeHold || !token) return;
    setBusyAction('release');
    setError('');
    setNotice('');
    try {
      await api.releaseHold(activeHold.holdId, token);
      sessionStorage.removeItem(holdStorageKey);
      checkoutIdemKeyRef.current = '';
      setActiveHold(null);
      setNotice('Seats released.');
      await loadSeats();
    } catch (err) {
      if (err.status === 404) {
        sessionStorage.removeItem(holdStorageKey);
        checkoutIdemKeyRef.current = '';
        setActiveHold(null);
        await loadSeats();
      } else {
        setError(err.message);
      }
    } finally {
      setBusyAction('');
    }
  }

  async function handleCheckout() {
    if (!activeHold || !token) return;
    setBusyAction('checkout');
    setError('');
    setNotice('');
    try {
      if (!checkoutIdemKeyRef.current) {
        checkoutIdemKeyRef.current = crypto.randomUUID();
      }
      const res = await api.checkout(activeHold.holdId, token, checkoutIdemKeyRef.current);
      sessionStorage.removeItem(holdStorageKey);
      checkoutIdemKeyRef.current = '';
      setActiveHold(null);
      navigate(`/bookings/${res.bookingId}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAction('');
    }
  }

  if (loading) {
    return <p className="loading-text">Loading...</p>;
  }

  if (!seatMap) {
    return (
      <section>
        {error && <div className="notice-error">{error}</div>}
        <p><Link to="/events">Back to events</Link></p>
      </section>
    );
  }

  const { show, summary } = seatMap;
  const heldSeatsList = activeHold?.seats?.length
    ? activeHold.seats
    : (activeHold?.seatIds || []).map((id) => seatById.get(id)).filter(Boolean);

  return (
    <section>
      <div className="show-header">
        <h1>{show.event.title}</h1>
        <div className="show-meta">
          <span className="mono">{formatDateIN(show.startsAt)}</span>
          <span>{show.venue.name}, {show.venue.city}</span>
          <span className="mono">{summary.available} of {summary.total} available</span>
        </div>
      </div>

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

      <div className="show-layout">
        <div className="seat-map-panel">
          <div className="seat-map-scroll">
            <div className="seat-map-canvas">
              <div className="stage-bar">STAGE</div>
              <div className="seat-grid" role="group" aria-label="Seat map">
              {rows.map(([rowLabel, rowSeats]) => {
                const aisleAfter = Math.ceil(rowSeats.length / 2);
                return (
                  <div key={rowLabel} className="seat-row">
                    <span className="seat-row-label" aria-hidden="true">
                      {rowLabel}
                    </span>
                    {rowSeats.map((seat, idx) => {
                      const isSelected = selectedIds.includes(seat.id);
                      const effectiveStatus = isSelected
                        ? 'selected'
                        : seat.status.toLowerCase();
                      const disabled = Boolean(activeHold) || seat.status !== 'AVAILABLE';
                      const cls = `seat-btn is-${effectiveStatus}`;
                      const ariaLabel = `Row ${rowLabel}, seat ${seat.seatNumber}, ${formatINR(seat.basePrice)}, ${effectiveStatus}`;

                      return (
                        <React.Fragment key={seat.id}>
                          {idx === aisleAfter && <span className="seat-aisle" aria-hidden="true" />}
                          <button
                            type="button"
                            className={cls}
                            disabled={disabled}
                            aria-label={ariaLabel}
                            aria-pressed={isSelected}
                            title={`${rowLabel}${seat.seatNumber} · ${seat.category} · ${formatINR(seat.basePrice)}`}
                            onClick={() => toggleSeat(seat)}
                          >
                            {seat.seatNumber}
                          </button>
                        </React.Fragment>
                      );
                    })}
                  </div>
                );
              })}
              </div>
            </div>
          </div>

          <div className="seat-legend" aria-label="Seat status legend">
            <span className="legend-item">
              <span className="legend-swatch is-available" aria-hidden="true" />
              Available
            </span>
            <span className="legend-item">
              <span className="legend-swatch is-selected" aria-hidden="true" />
              Selected
            </span>
            <span className="legend-item">
              <span className="legend-swatch is-held" aria-hidden="true" />
              Held
            </span>
            <span className="legend-item">
              <span className="legend-swatch is-booked" aria-hidden="true" />
              Booked
            </span>
          </div>
        </div>

        <aside className="summary-panel" aria-label="Your seats">
          <h2>Your seats</h2>

          {activeHold ? (
            <>
              <div className="hold-countdown" role="status">
                Seats held for {countdown}
              </div>

              <ul className="summary-list">
                {heldSeatsList.map((seat) => (
                  <li key={seat.id} className="summary-item">
                    <span className="summary-seat-label">
                      {seat.rowLabel}{seat.seatNumber} ({seat.category})
                    </span>
                    <span className="mono">{formatINR(seat.basePrice)}</span>
                  </li>
                ))}
              </ul>

              <div className="summary-total">
                <span>Total</span>
                <span className="mono">{formatINR(activeHold.totalAmount)}</span>
              </div>

              <div className="summary-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={busyAction !== ''}
                  onClick={handleCheckout}
                >
                  {busyAction === 'checkout' ? 'Submitting...' : 'Pay and confirm'}
                </button>
                <button
                  type="button"
                  className="btn-link"
                  disabled={busyAction !== ''}
                  onClick={handleReleaseHold}
                  style={{ textAlign: 'left' }}
                >
                  {busyAction === 'release' ? 'Releasing...' : 'Release'}
                </button>
              </div>
            </>
          ) : (
            <>
              {selectedSeats.length === 0 ? (
                <p className="muted" style={{ fontSize: 14 }}>
                  Pick up to 6 available seats from the map.
                </p>
              ) : (
                <>
                  <ul className="summary-list">
                    {selectedSeats.map((seat) => (
                      <li key={seat.id} className="summary-item">
                        <span className="summary-seat-label">
                          {seat.rowLabel}{seat.seatNumber} ({seat.category})
                        </span>
                        <span className="mono">{formatINR(seat.basePrice)}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="summary-total">
                    <span>Total</span>
                    <span className="mono">{formatINR(selectedTotal)}</span>
                  </div>
                </>
              )}

              <div className="summary-actions">
                {token ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={selectedSeats.length === 0 || busyAction !== ''}
                    onClick={handleHoldSeats}
                  >
                    {busyAction === 'hold' ? 'Holding...' : 'Hold seats'}
                  </button>
                ) : (
                  <Link
                    to="/login"
                    state={{ from: location.pathname }}
                    className="btn"
                    style={{ textAlign: 'center', textDecoration: 'none' }}
                  >
                    Sign in to hold seats
                  </Link>
                )}

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busyAction !== ''}
                  onClick={loadSeats}
                >
                  Refresh map
                </button>
              </div>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
