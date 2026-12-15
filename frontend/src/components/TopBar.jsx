import React from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import './TopBar.css';

export default function TopBar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  function handleSignOut() {
    logout();
    navigate('/login');
  }

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-left">
          <Link to="/events" className="topbar-wordmark">
            SeatSurge
          </Link>
          <nav className="topbar-nav" aria-label="Main navigation">
            <NavLink
              to="/events"
              className={({ isActive }) => (isActive ? 'topbar-link active' : 'topbar-link')}
            >
              Events
            </NavLink>
            <NavLink
              to="/bookings"
              className={({ isActive }) => (isActive ? 'topbar-link active' : 'topbar-link')}
            >
              My bookings
            </NavLink>
            {user?.role === 'ADMIN' && (
              <NavLink
                to="/admin"
                className={({ isActive }) => (isActive ? 'topbar-link active' : 'topbar-link')}
              >
                Admin
              </NavLink>
            )}
          </nav>
        </div>

        <div className="topbar-right">
          {user ? (
            <>
              <span className="topbar-email">{user.email}</span>
              <button type="button" className="btn-link" onClick={handleSignOut}>
                Sign out
              </button>
            </>
          ) : (
            <Link to="/login" className="topbar-link">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
