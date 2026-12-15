import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import './WaitingRoomPage.css';

export default function WaitingRoomPage() {
  const { showId } = useParams();
  const { token } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const admissionStorageKey = `ss_admission_${showId}`;

  const [show, setShow] = useState(null);
  const [queueState, setQueueState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .getShow(showId)
      .then((res) => setShow(res.show))
      .catch(() => {});
  }, [showId]);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    let pollTimer = null;

    async function syncQueue() {
      try {
        let status = await api.queueStatus(showId, token);
        if (!active) return;

        if (status.status === 'NOT_IN_QUEUE') {
          status = await api.joinQueue(showId, token);
          if (!active) return;
        }

        setQueueState(status);
        setError('');

        if (status.status === 'BYPASS') {
          navigate(`/shows/${showId}`, { replace: true });
          return;
        }

        if (status.status === 'ADMITTED' && status.admissionToken) {
          sessionStorage.setItem(admissionStorageKey, status.admissionToken);
          navigate(`/shows/${showId}`, { replace: true });
          return;
        }

        pollTimer = setTimeout(syncQueue, 2000);
      } catch (err) {
        if (active) {
          setError(err.message);
          pollTimer = setTimeout(syncQueue, 3000);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    syncQueue();

    return () => {
      active = false;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [token, showId, admissionStorageKey, navigate]);

  if (!token) {
    return (
      <section className="waiting-wrap">
        <h1>Waiting room</h1>
        <p>Sign in to join the line for this show.</p>
        <Link to="/login" state={{ from: location.pathname }}>
          Sign in
        </Link>
      </section>
    );
  }

  return (
    <section className="waiting-wrap">
      <h1>You&apos;re in line</h1>

      {show && (
        <p className="muted">
          {show.event.title} · {show.venue.name}, {show.venue.city}
        </p>
      )}

      {error && (
        <div className="notice-error" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <p className="loading-text">Loading...</p>
      ) : (
        <div className="waiting-box" role="status" aria-live="polite">
          <div className="muted" style={{ fontSize: 13 }}>
            Current position
          </div>
          <div className="waiting-position">
            {queueState?.position ? `#${queueState.position}` : '—'}
          </div>
          {queueState?.queueSize ? (
            <p className="mono muted" style={{ fontSize: 13, marginBottom: 10 }}>
              {queueState.queueSize} in queue
            </p>
          ) : null}
          <p style={{ fontSize: 14, marginBottom: 0 }}>
            This page updates automatically and will open the seat map as soon as your turn arrives.
          </p>
        </div>
      )}

      <Link to="/events">Back to events</Link>
    </section>
  );
}
