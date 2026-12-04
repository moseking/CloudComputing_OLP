import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, readToken, saveToken, csrfToken, refreshAccessToken, tokenExpiresSoon, logoutSession, logoutPending, markLogout } from './api/client.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(!logoutPending() && Boolean(readToken() || csrfToken()));
  const [bootstrapError, setBootstrapError] = useState(null);
  const [sessionNotice, setSessionNotice] = useState(false);
  const requestId = useRef(0);
  const controller = useRef(null);
  const logoutChannel = useRef(null);

  const clearSession = useCallback((unauthorized = false) => {
    setSessionNotice(unauthorized);
    requestId.current += 1;
    controller.current?.abort();
    saveToken(null);
    setUser(null);
    setBootstrapError(null);
    setLoading(false);
  }, []);

  const retryBootstrap = useCallback(async () => {
    controller.current?.abort();
    const currentRequest = ++requestId.current;
    let token = readToken();
    setUser(null);
    setBootstrapError(null);
    if (logoutPending()) {
      saveToken(null); setLoading(false);
      logoutSession().catch(() => {});
      return;
    }
    if (!token && !csrfToken()) {
      setLoading(false);
      return;
    }
    const pending = new AbortController();
    controller.current = pending;
    setLoading(true);
    try {
      if (!token) token = await refreshAccessToken();
      const data = await api('/api/users/me', { signal: pending.signal });
      if (currentRequest === requestId.current && !pending.signal.aborted) {
        setUser(data.user);
      }
    } catch (error) {
      if (pending.signal.aborted || currentRequest !== requestId.current) return;
      if ([401, 403].includes(error.status)) clearSession(true);
      else setBootstrapError(error);
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [clearSession]);

  useEffect(() => {
    const unauthorized = () => clearSession(true);
    const changed = () => retryBootstrap();
    window.addEventListener('oelp:identity-changed', changed);
    window.addEventListener('oelp:unauthorized', unauthorized);
    const reconnect = () => { if (logoutPending()) logoutSession().catch(() => {}); };
    window.addEventListener('online', reconnect);
    retryBootstrap();
    return () => {
      requestId.current += 1;
      controller.current?.abort();
      window.removeEventListener('oelp:unauthorized', unauthorized);
      window.removeEventListener('oelp:identity-changed', changed);
      window.removeEventListener('online', reconnect);
    };
  }, [clearSession, retryBootstrap]);

  useEffect(() => {
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('oelp-session') : null;
    logoutChannel.current = channel;
    if (channel) channel.onmessage = event => {
      if (event.data === 'logout') clearSession();
      if (event.data === 'login') { clearSession(); retryBootstrap(); }
    };
    const timer = setInterval(() => {
      if (!readToken() || !csrfToken() || !tokenExpiresSoon()) return;
      refreshAccessToken().catch(error => {
        if ([401,403].includes(error.status)) clearSession(true);
        else if (error.name !== 'AbortError') { setUser(null); setBootstrapError(error); }
      });
    }, 30000);
    return () => { clearInterval(timer); channel?.close(); };
  }, [clearSession, retryBootstrap]);

  const login = async (body) => {
    const result = await api('/api/users/login', { method: 'POST', body });
    requestId.current += 1;
    controller.current?.abort();
    markLogout(false);
    saveToken(result.access_token);
    setSessionNotice(false);
    setUser(result.user);
    logoutChannel.current?.postMessage('login');
    setBootstrapError(null);
    setLoading(false);
    return result.user;
  };
  const logout = async () => {
    markLogout(true);
    const serverLogout = logoutSession();
    logoutChannel.current?.postMessage('logout');
    clearSession();
    window.location.hash = '/';
    try { await serverLogout; } catch { /* Keep the non-secret logout-pending flag; never silently restore an offline logout. */ }
  };
  return (
    <AuthContext.Provider value={{ user, loading, clearSession, sessionNotice, bootstrapError, retryBootstrap, login, logout, setUser }}>
      {children}
    </AuthContext.Provider>
  );
}
