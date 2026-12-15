import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import './AdminPage.css';

export default function AdminPage() {
  const { token, user } = useAuth();

  const [venues, setVenues] = useState([]);
  const [events, setEvents] = useState([]);
  const [shows, setShows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Venue form
  const [venueName, setVenueName] = useState('');
  const [venueCity, setVenueCity] = useState('');
  const [rows, setRows] = useState(10);
  const [seatsPerRow, setSeatsPerRow] = useState(10);
  const [defaultPriceRupees, setDefaultPriceRupees] = useState(500);

  // Event form
  const [eventTitle, setEventTitle] = useState('');
  const [eventDesc, setEventDesc] = useState('');

  // Show form
  const [showEventId, setShowEventId] = useState('');
  const [showVenueId, setShowVenueId] = useState('');
  const [saleStartsAt, setSaleStartsAt] = useState('');
  const [startsAt, setStartsAt] = useState('');

  // Waiting room form
  const [wrShowId, setWrShowId] = useState('');
  const [wrEnabled, setWrEnabled] = useState(true);
  const [wrAdmitPerSec, setWrAdmitPerSec] = useState(10);

  const loadAdminData = useCallback(async () => {
    if (!token || user?.role !== 'ADMIN') {
      setLoading(false);
      return;
    }
    try {
      const [vRes, eRes] = await Promise.all([api.adminListVenues(token), api.listEvents()]);
      const vList = vRes.venues || [];
      const eList = eRes.events || [];
      setVenues(vList);
      setEvents(eList);

      if (!showVenueId && vList[0]) setShowVenueId(vList[0].id);
      if (!showEventId && eList[0]) setShowEventId(eList[0].id);

      const details = await Promise.all(eList.map((e) => api.getEvent(e.id).then((r) => r.event)));
      const allShows = details.flatMap((e) =>
        (e.shows || []).map((s) => ({ ...s, eventTitle: e.title }))
      );
      setShows(allShows);
      if (!wrShowId && allShows[0]) setWrShowId(allShows[0].id);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token, user, showVenueId, showEventId, wrShowId]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  if (!token || user?.role !== 'ADMIN') {
    return (
      <section>
        <h1>Admin</h1>
        <p className="notice-error">Admin access required.</p>
        <Link to="/events">Back to events</Link>
      </section>
    );
  }

  async function handleCreateVenue(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await api.adminCreateVenue(
        {
          name: venueName,
          city: venueCity,
          rows: Number(rows),
          seatsPerRow: Number(seatsPerRow),
          defaultCategory: 'STANDARD',
          defaultPrice: Math.round(Number(defaultPriceRupees) * 100),
        },
        token
      );
      setVenueName('');
      setVenueCity('');
      setNotice(`Created venue "${res.venue.name}" (${res.venue.seatCount} seats).`);
      await loadAdminData();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCreateEvent(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await api.adminCreateEvent({ title: eventTitle, description: eventDesc }, token);
      setEventTitle('');
      setEventDesc('');
      setNotice(`Created event "${res.event.title}".`);
      await loadAdminData();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCreateShow(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await api.adminCreateShow(
        {
          eventId: showEventId,
          venueId: showVenueId,
          saleStartsAt: new Date(saleStartsAt).toISOString(),
          startsAt: new Date(startsAt).toISOString(),
          status: 'ON_SALE',
        },
        token
      );
      setNotice(`Created show (${res.show.id.slice(0, 8)}).`);
      await loadAdminData();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleWaitingRoom(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await api.adminConfigureWaitingRoom(
        wrShowId,
        { enabled: wrEnabled, admitPerSecond: Number(wrAdmitPerSec) },
        token
      );
      setNotice(
        res.enabled
          ? `Waiting room enabled (${res.admitPerSecond}/sec).`
          : 'Waiting room disabled.'
      );
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section>
      <h1>Admin</h1>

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
      ) : (
        <div className="admin-grid">
          <form className="admin-section" onSubmit={handleCreateVenue}>
            <h2>Create venue</h2>
            <div className="admin-field">
              <label htmlFor="v-name">Venue name</label>
              <input
                id="v-name"
                value={venueName}
                onChange={(e) => setVenueName(e.target.value)}
                required
              />
            </div>
            <div className="admin-field">
              <label htmlFor="v-city">City</label>
              <input
                id="v-city"
                value={venueCity}
                onChange={(e) => setVenueCity(e.target.value)}
                required
              />
            </div>
            <div className="admin-row-2">
              <div className="admin-field">
                <label htmlFor="v-rows">Rows</label>
                <input
                  id="v-rows"
                  type="number"
                  min="1"
                  max="50"
                  value={rows}
                  onChange={(e) => setRows(e.target.value)}
                  required
                />
              </div>
              <div className="admin-field">
                <label htmlFor="v-cols">Seats per row</label>
                <input
                  id="v-cols"
                  type="number"
                  min="1"
                  max="100"
                  value={seatsPerRow}
                  onChange={(e) => setSeatsPerRow(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="admin-field">
              <label htmlFor="v-price">Base price (INR)</label>
              <input
                id="v-price"
                type="number"
                min="0"
                value={defaultPriceRupees}
                onChange={(e) => setDefaultPriceRupees(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn">
              Create venue
            </button>
          </form>

          <form className="admin-section" onSubmit={handleCreateEvent}>
            <h2>Create event</h2>
            <div className="admin-field">
              <label htmlFor="e-title">Title</label>
              <input
                id="e-title"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                required
              />
            </div>
            <div className="admin-field">
              <label htmlFor="e-desc">Description</label>
              <textarea
                id="e-desc"
                rows={3}
                value={eventDesc}
                onChange={(e) => setEventDesc(e.target.value)}
              />
            </div>
            <button type="submit" className="btn">
              Create event
            </button>
          </form>

          <form className="admin-section" onSubmit={handleCreateShow}>
            <h2>Create show</h2>
            <div className="admin-field">
              <label htmlFor="s-event">Event</label>
              <select
                id="s-event"
                value={showEventId}
                onChange={(e) => setShowEventId(e.target.value)}
                required
              >
                {events.map((evt) => (
                  <option key={evt.id} value={evt.id}>
                    {evt.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-field">
              <label htmlFor="s-venue">Venue</label>
              <select
                id="s-venue"
                value={showVenueId}
                onChange={(e) => setShowVenueId(e.target.value)}
                required
              >
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}, {v.city} ({v.seatCount} seats)
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-field">
              <label htmlFor="s-sale">Sale starts at</label>
              <input
                id="s-sale"
                type="datetime-local"
                value={saleStartsAt}
                onChange={(e) => setSaleStartsAt(e.target.value)}
                required
              />
            </div>
            <div className="admin-field">
              <label htmlFor="s-start">Show starts at</label>
              <input
                id="s-start"
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn" disabled={!showEventId || !showVenueId}>
              Create show
            </button>
          </form>

          <form className="admin-section" onSubmit={handleWaitingRoom}>
            <h2>Waiting room</h2>
            <div className="admin-field">
              <label htmlFor="wr-show">Show</label>
              <select
                id="wr-show"
                value={wrShowId}
                onChange={(e) => setWrShowId(e.target.value)}
                required
              >
                {shows.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.eventTitle} ({s.id.slice(0, 8)})
                  </option>
                ))}
              </select>
            </div>
            <label className="admin-checkbox" htmlFor="wr-enabled">
              <input
                id="wr-enabled"
                type="checkbox"
                checked={wrEnabled}
                onChange={(e) => setWrEnabled(e.target.checked)}
              />
              Enable waiting room for this show
            </label>
            <div className="admin-field">
              <label htmlFor="wr-rate">Admit users per second</label>
              <input
                id="wr-rate"
                type="number"
                min="1"
                max="5000"
                value={wrAdmitPerSec}
                onChange={(e) => setWrAdmitPerSec(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn" disabled={!wrShowId}>
              Save waiting room
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
