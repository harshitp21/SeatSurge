import React, { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem('ss_token') || '');
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem('ss_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    api
      .me(token)
      .then((res) => {
        if (active && res?.user) {
          setUser(res.user);
          localStorage.setItem('ss_user', JSON.stringify(res.user));
        }
      })
      .catch((err) => {
        if (active && err.status === 401) {
          setToken('');
          setUser(null);
          localStorage.removeItem('ss_token');
          localStorage.removeItem('ss_user');
        }
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function login(credentials) {
    const res = await api.login(credentials);
    setToken(res.token);
    setUser(res.user);
    localStorage.setItem('ss_token', res.token);
    localStorage.setItem('ss_user', JSON.stringify(res.user));
    return res;
  }

  async function register(payload) {
    const res = await api.register(payload);
    setToken(res.token);
    setUser(res.user);
    localStorage.setItem('ss_token', res.token);
    localStorage.setItem('ss_user', JSON.stringify(res.user));
    return res;
  }

  function logout() {
    setToken('');
    setUser(null);
    localStorage.removeItem('ss_token');
    localStorage.removeItem('ss_user');
  }

  return (
    <AuthContext.Provider value={{ token, user, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
