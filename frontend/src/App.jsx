import React from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import TopBar from './components/TopBar.jsx';
import AuthPage from './pages/AuthPage.jsx';
import EventsPage from './pages/EventsPage.jsx';
import ShowPage from './pages/ShowPage.jsx';
import BookingStatusPage from './pages/BookingStatusPage.jsx';
import MyBookingsPage from './pages/MyBookingsPage.jsx';
import WaitingRoomPage from './pages/WaitingRoomPage.jsx';
import AdminPage from './pages/AdminPage.jsx';

function NotFoundPage() {
  return (
    <section>
      <h1>Page not found</h1>
      <p className="muted">The page you requested does not exist.</p>
      <Link to="/events">Browse events</Link>
    </section>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <div className="page-shell">
          <TopBar />
          <main className="page-main">
            <Routes>
              <Route path="/" element={<Navigate to="/events" replace />} />
              <Route path="/events" element={<EventsPage />} />
              <Route path="/login" element={<AuthPage initialMode="login" />} />
              <Route path="/register" element={<AuthPage initialMode="register" />} />
              <Route path="/shows/:showId" element={<ShowPage />} />
              <Route path="/shows/:showId/queue" element={<WaitingRoomPage />} />
              <Route path="/bookings" element={<MyBookingsPage />} />
              <Route path="/bookings/:bookingId" element={<BookingStatusPage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </main>
        </div>
      </AuthProvider>
    </BrowserRouter>
  );
}
