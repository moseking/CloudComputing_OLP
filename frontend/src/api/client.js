import { apiErrorMessage, t } from '../lib/i18n.js';
export const API_BASE = (import.meta.env?.VITE_API_BASE_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'oelp_access_token';
let refreshFlight = null;
let epoch = 0;
export const readToken = () => sessionStorage.getItem(TOKEN_KEY);
export const saveToken = token => {
  epoch++;
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
};
export const logoutPending = () => { try { return globalThis.localStorage?.getItem('oelp.logout-pending') === '1'; } catch { return false; } };
export const markLogout = pending => { try { if (pending) globalThis.localStorage?.setItem('oelp.logout-pending', '1'); else globalThis.localStorage?.removeItem('oelp.logout-pending'); } catch {} };
export const csrfToken = () => document.cookie.split('; ').find(row => row.startsWith('oelp_csrf='))?.slice(10) || '';
export function tokenExpiresSoon(token = readToken()) {
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000 < Date.now() + 30000; }
  catch { return false; }
}
const failure = (data, status) => Object.assign(new Error(apiErrorMessage(data.error, status)), { status, code: data.error?.code, fields: data.error?.fields });
async function raw(path, { method = 'GET', body, headers = {}, signal, keepalive = false } = {}) {
  const binary = body instanceof Blob || body instanceof FormData;
  const timeout = AbortSignal.timeout(15000);
  return fetch(API_BASE + path, {
    method, credentials: 'include', keepalive,
    headers: { ...(!binary && body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body ? { body: binary ? body : JSON.stringify(body) } : {}),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}
export async function refreshAccessToken() {
  if (refreshFlight) return refreshFlight;
  const version = epoch;
  const refresh = async () => {
    const csrf = csrfToken();
    if (!csrf) throw Object.assign(new Error(t('Vui lòng đăng nhập lại.')), { status: 401 });
    const response = await raw('/api/users/refresh', { method: 'POST', headers: { 'X-CSRF-Token': csrf } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw failure(data, response.status);
    if (epoch !== version) throw Object.assign(new Error('Session changed'), { name: 'AbortError' });
    const identity = value => { try { const claims = JSON.parse(atob(value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); return claims.sub + ':' + claims.role; } catch { return null; } };
    const previous = identity(readToken() || '');
    saveToken(data.access_token);
    if (previous && previous !== identity(data.access_token)) {
      window.dispatchEvent(new Event('oelp:identity-changed'));
      throw Object.assign(new Error('Account changed'), { name: 'AbortError' });
    }
    return data.access_token;
  };
  refreshFlight = (navigator.locks ? navigator.locks.request('oelp-refresh', refresh) : refresh()).finally(() => { refreshFlight = null; });
  return refreshFlight;
}
function unauthorized() {
  saveToken(null);
  window.dispatchEvent(new Event('oelp:unauthorized'));
}
export async function api(path, options = {}) {
  const authEndpoint = /^\/api\/users\/(login|register|refresh|logout|forgot-password|reset-password|verify-email|verify-registration-email|resend-verification)$/.test(path);
  let token = readToken();
  if (!authEndpoint && token && tokenExpiresSoon(token) && csrfToken()) {
    try { token = await refreshAccessToken(); }
    catch (error) { if ([401, 403].includes(error.status)) unauthorized(); throw error; }
  }
  const request = () => raw(path, { ...options, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
  let response = await request();
  if (response.status === 401 && token && !authEndpoint) {
    // At most one retry. Network/timeout/5xx do not destroy an otherwise valid session.
    try { token = await refreshAccessToken(); response = await request(); }
    catch (error) { if ([401, 403].includes(error.status)) unauthorized(); throw error; }
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token && !authEndpoint) unauthorized();
    throw failure(data, response.status);
  }
  return data;
}
export async function logoutSession() {
  await refreshFlight?.catch(() => {});
  const csrf = csrfToken();
  if (csrf) await api('/api/users/logout', { method: 'POST', headers: { 'X-CSRF-Token': csrf } });
  markLogout(false);
}
export const getJson = path => api(path);
export const userEvent = () => window.dispatchEvent(new Event('oelp:user-event'));
export const message = error => error.name === 'TimeoutError'
  ? t('Yêu cầu quá thời gian. Vui lòng thử lại.')
  : error instanceof TypeError ? t('Không kết nối được API. Kiểm tra hệ thống rồi thử lại.') : error.message;
