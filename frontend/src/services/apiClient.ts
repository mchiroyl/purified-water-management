import { ApiError, type ApiErrorPayload } from '../types/api';

export const baseUrl = import.meta.env.VITE_API_BASE_URL ?? '/api';
let accessToken: string | null = (typeof sessionStorage !== 'undefined')
  ? (() => {
      try {
        return sessionStorage.getItem('agua_pura:access_token');
      } catch {
        return null;
      }
    })()
  : null;

let refreshPromise: Promise<string> | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
  if (typeof sessionStorage !== 'undefined') {
    try {
      if (token) {
        sessionStorage.setItem('agua_pura:access_token', token);
      } else {
        sessionStorage.removeItem('agua_pura:access_token');
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }
}

export function getAccessToken(): string | null {
  return accessToken;
}

export async function ensureFreshAccessToken(): Promise<string | null> {
  try {
    return await refreshOnce();
  } catch {
    return null;
  }
}

export function resolveApiUrl(path?: string | null): string {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  const base = (baseUrl || '/api').replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;

  if (base.endsWith('/api')) {
    if (cleanPath.startsWith('/api/')) {
      return `${base}${cleanPath.slice(4)}`;
    }
    return `${base}${cleanPath}`;
  }

  if (cleanPath.startsWith('/api/')) {
    return `${base}${cleanPath}`;
  }
  return `${base}/api${cleanPath}`;
}

function isAuthEndpoint(path: string): boolean {
  return path.startsWith('/auth/');
}

function publish(name: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name));
}

class RefreshUnavailableError extends Error {
  constructor() {
    super('El servicio de renovación no está disponible.');
    this.name = 'RefreshUnavailableError';
  }
}

export class RefreshRejectedError extends Error {
  constructor() {
    super('La sesión ya no está vigente.');
    this.name = 'RefreshRejectedError';
  }
}

async function refreshAccessToken(): Promise<string> {
  const refreshController = new AbortController();
  const refreshTimer = setTimeout(() => refreshController.abort(new DOMException('Tiempo de espera de autenticación agotado.', 'TimeoutError')), 3_500);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      signal: refreshController.signal,
      headers: { Accept: 'application/json' },
      credentials: 'include',
    });
  } finally {
    clearTimeout(refreshTimer);
  }
  if (response.status < 500) publish('agua-pura:request-success');
  if (response.status >= 500) {
    publish('agua-pura:request-failure');
    throw new RefreshUnavailableError();
  }
  if (!response.ok) throw new RefreshRejectedError();
  const payload = await response.json() as { accessToken?: string };
  if (!payload.accessToken) throw new Error('El servidor no devolvió un token de sesión.');
  setAccessToken(payload.accessToken);
  return payload.accessToken;
}

async function refreshOnce(): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = refreshAccessToken()
      .catch(error => {
        if (!(error instanceof RefreshRejectedError)) throw error;
        setAccessToken(null);
        publish('agua-pura:session-expired');
        throw error;
      })
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

let isOfflineOverride: (() => boolean | null) | null = null;

export function registerOfflineCheck(check: () => boolean | null): void {
  isOfflineOverride = check;
}

function headersFor(init: RequestInit, accept: string): Headers {
  const headers = new Headers(init.headers);
  headers.set('Accept', accept);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  else headers.delete('Authorization');
  return headers;
}

export type ApiRequestInit = RequestInit & { timeoutMs?: number };

async function fetchWithRefresh(path: string, init: ApiRequestInit, accept: string): Promise<Response> {
  if (isOfflineOverride?.() && !path.startsWith('/auth/')) {
    // NOTE: Do NOT publish 'agua-pura:request-failure' here.
    // This is intentional FORCE_OFFLINE mode, not a real network failure.
    // Publishing the failure event would trigger afterRequestFailure() in ConnectionManager
    // causing repeated state bouncing even when the user chose offline mode.
    throw new TypeError('Modo local activo: conexión externa suspendida.');
  }

  const { timeoutMs = 8_000, ...fetchInit } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Tiempo de espera de red agotado.', 'TimeoutError')), timeoutMs);

  let combinedSignal: AbortSignal = controller.signal;
  if (fetchInit.signal) {
    if (fetchInit.signal.aborted) {
      controller.abort();
    } else if (typeof AbortSignal.any === 'function') {
      combinedSignal = AbortSignal.any([fetchInit.signal, controller.signal]);
    } else {
      fetchInit.signal.addEventListener('abort', () => controller.abort());
    }
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...fetchInit,
      signal: combinedSignal,
      headers: headersFor(fetchInit, accept),
      credentials: 'include',
    });
  } catch (error) {
    publish('agua-pura:request-failure');
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (response.status < 500) publish('agua-pura:request-success');

  if (response.status === 401 && !isAuthEndpoint(path)) {
    try {
      await refreshOnce();
      const retryController = new AbortController();
      const retryTimer = setTimeout(() => retryController.abort(new DOMException('Tiempo de espera de red agotado.', 'TimeoutError')), timeoutMs);
      try {
        response = await fetch(`${baseUrl}${path}`, {
          ...fetchInit,
          signal: retryController.signal,
          headers: headersFor(fetchInit, accept),
          credentials: 'include',
        });
      } finally {
        clearTimeout(retryTimer);
      }
      if (response.status < 500) publish('agua-pura:request-success');
    } catch (error) {
      // Transport and backend outages are surfaced as request failures without expiring the session.
      if (error instanceof TypeError) publish('agua-pura:request-failure');
      throw error;
    }
  }
  return response;
}

async function throwApiError(response: Response, fallbackMessage: string): Promise<never> {
  const fallback: ApiErrorPayload = {
    code: 'HTTP_ERROR',
    message: fallbackMessage,
    correlationId: response.headers.get('X-Correlation-Id') ?? 'unknown',
    timestamp: new Date().toISOString(),
  };
  const payload = await response.json().catch(() => fallback) as ApiErrorPayload;
  throw new ApiError(response.status, payload);
}

const CACHE_PREFIX = 'agua_pura:cache:';

export function getLocalCache<T>(path: string): T | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${path}`);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function setLocalCache<T>(path: string, data: T): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(`${CACHE_PREFIX}${path}`, JSON.stringify(data));
  } catch {
    // Ignore quota errors if storage is full
  }
}

const PRELOAD_MIN_INTERVAL_MS = 10 * 60 * 1000;
let lastPreloadAt = 0;
let lastPreloadKey = '';

export function resetOfflinePreloadThrottle(): void {
  lastPreloadAt = 0;
  lastPreloadKey = '';
}

export async function preloadOfflineCatalogs(roles: string[] = []): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine || isOfflineOverride?.()) return;
  const roleKey = [...roles].sort().join(',');
  const now = Date.now();
  if (lastPreloadKey === roleKey && now - lastPreloadAt < PRELOAD_MIN_INTERVAL_MS) {
    return;
  }
  lastPreloadAt = now;
  lastPreloadKey = roleKey;

  // Solo catálogos ligeros de referencia; historiales (/sales, /settlements, /audit) se cargan bajo demanda con filtro de fecha.
  const common = [
    '/company-configuration',
    '/routes',
    '/products',
    '/pricing/lists',
    '/inventory/locations',
    '/loads?activeOnly=true',
    '/wastes/types',
  ];
  await Promise.allSettled(common.map(ep => apiRequest(ep)));
}

export async function apiRequest<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const isGet = !init.method || init.method.toUpperCase() === 'GET';

  // Si estamos en modo offline forzado y es lectura (GET), responder de inmediato desde la caché local
  if (isGet && isOfflineOverride?.() && !path.startsWith('/auth/')) {
    const cached = getLocalCache<T>(path);
    if (cached !== null) {
      return cached;
    }
  }

  try {
    const response = await fetchWithRefresh(path, init, 'application/json');
    if (response.status >= 500) publish('agua-pura:request-failure');
    if (response.status === 204) return undefined as T;
    if (!response.ok) {
      if (isGet && response.status >= 500) {
        const cached = getLocalCache<T>(path);
        if (cached !== null) {
          return cached;
        }
      }
      return throwApiError(response, 'No fue posible completar la solicitud.');
    }
    const data = await response.json() as T;
    if (isGet) {
      setLocalCache(path, data);
    }
    return data;
  } catch (err) {
    if (isGet && (err instanceof TypeError || (err as DOMException)?.name === 'TimeoutError' || (typeof navigator !== 'undefined' && !navigator.onLine))) {
      const cached = getLocalCache<T>(path);
      if (cached !== null) {
        return cached;
      }
    }
    throw err;
  }
}

export async function apiBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  return apiFile(path, 'application/pdf', init);
}

export async function apiFile(path: string, accept = 'application/octet-stream', init: RequestInit = {}): Promise<Blob> {
  const response = await fetchWithRefresh(path, init, accept);
  if (response.status >= 500) publish('agua-pura:request-failure');
  if (!response.ok) return throwApiError(response, 'No fue posible obtener el archivo solicitado.');
  return response.blob();
}
