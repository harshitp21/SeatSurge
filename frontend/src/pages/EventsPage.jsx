import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { formatEventDay, formatEventTime, formatINR } from '../utils/format.js';
import './EventsPage.css';

export default function EventsPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    async function loadEvents() {
      setLoading(true);
      setError('');
      try {
        const listRes = await api.listEvents();
        const events = listRes.events || [];

        const detailResults = await Promise.all(
          events.map((evt) => api.getEvent(evt.id).then((r) => r.event))
        );

        const showRows = [];
        const showRequests = [];

        for (const evt of detailResults) {
          const shows = evt.shows || [];
          if (shows.length === 0) {
            showRows.push({
              key: evt.id,
              eventId: evt.id,
              showId: null,
              title: evt.title,
              startsAt: null,
              venueName: 'Venue pending',
              venueCity: '',
              minPrice: null,
            });
          } else {
            for (const show of shows) {
              showRequests.push(
                api.getShowSeats(show.id).then((seatData) => {
                  const prices = (seatData.seats || []).map((s) => s.basePrice);
                  const minPrice = prices.length > 0 ? Math.min(...prices) : null;
                  const venue = seatData.show?.venue;
                  return {
                    key: show.id,
                    eventId: evt.id,
                    showId: show.id,
                    title: evt.title,
                    startsAt: show.startsAt,
                    venueName: venue?.name || '',
                    venueCity: venue?.city || '',
                    minPrice,
                    status: show.status,
                  };
                })
              );
            }
          }
        }

        const resolvedShows = await Promise.all(showRequests);
        const combined = [...resolvedShows, ...showRows].sort((a, b) => {
          if (!a.startsAt) return 1;
          if (!b.startsAt) return -1;
          return new Date(a.startsAt) - new Date(b.startsAt);
        });

        if (active) {
          setRows(combined);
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

    loadEvents();
    return () => {
      active = false;
    };
  }, []);

  return (
    <section>
      <div className="events-header">
        <h1>Events</h1>
      </div>

      {error && (
        <div className="notice-error" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <p className="loading-text">Loading...</p>
      ) : rows.length === 0 ? (
        <p className="empty-text">No upcoming events are listed right now.</p>
      ) : (
        <ul className="events-list">
          {rows.map((row) => (
            <li key={row.key} className="events-row">
              <span className="events-date">
                {row.startsAt ? (
                  <>
                    <span>{formatEventDay(row.startsAt)}</span>
                    <span className="events-time">{formatEventTime(row.startsAt)}</span>
                  </>
                ) : (
                  'Date TBD'
                )}
              </span>

              <span className="events-title">
                {row.showId ? (
                  <Link to={`/shows/${row.showId}`}>{row.title}</Link>
                ) : (
                  row.title
                )}
              </span>

              <span className="events-venue">
                <span>{row.venueName}</span>
                {row.venueCity && <span className="events-city">{row.venueCity}</span>}
              </span>

              <span className="events-price">
                {row.minPrice !== null ? `from ${formatINR(row.minPrice)}` : '—'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
