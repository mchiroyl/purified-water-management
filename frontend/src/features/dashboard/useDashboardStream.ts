import { useEffect, useRef, useState } from 'react';
import { connectionManager } from '../connectivity/ConnectionManager';
import { ensureFreshAccessToken, getAccessToken, resolveApiUrl } from '../../services/apiClient';

export type DashboardStreamStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'paused';

export type DashboardStreamEvent = {
  types: string[];
  scopes: string[];
  at: string;
};

type UseDashboardStreamOptions = {
  enabled: boolean;
  onEvent: (event: DashboardStreamEvent) => void;
  onReconnect?: () => void;
};

const INITIAL_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 30_000;

export function parseSseBlock(rawBlock: string): { event: string; data: string } | null {
  const lines = rawBlock.split(/\r?\n/);
  let event = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) {
      continue;
    }
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    if (field === 'event') {
      event = value;
    } else if (field === 'data') {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) {
    return null;
  }
  return { event, data: dataLines.join('\n') };
}

export function useDashboardStream({ enabled, onEvent, onReconnect }: UseDashboardStreamOptions): {
  status: DashboardStreamStatus;
} {
  const [status, setStatus] = useState<DashboardStreamStatus>('idle');
  const onEventRef = useRef(onEvent);
  const onReconnectRef = useRef(onReconnect);
  onEventRef.current = onEvent;
  onReconnectRef.current = onReconnect;

  useEffect(() => {
    const isTest = typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test';
    if (!enabled || isTest || typeof window === 'undefined' || typeof fetch === 'undefined') {
      setStatus('idle');
      return;
    }

    let disposed = false;
    let activeController: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = INITIAL_BACKOFF_MS;
    let hasConnectedOnce = false;
    let wasPausedOrDisconnected = false;

    const clearTimer = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const canStreamNow = (): boolean => {
      if (disposed) return false;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
      const snap = connectionManager.getSnapshot();
      if (snap.mode === 'FORCE_OFFLINE' || snap.state === 'OFFLINE') return false;
      return true;
    };

    const abortActive = () => {
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
    };

    const scheduleReconnect = () => {
      clearTimer();
      if (!canStreamNow()) {
        wasPausedOrDisconnected = true;
        setStatus('paused');
        return;
      }
      wasPausedOrDisconnected = true;
      setStatus('reconnecting');
      const delay = backoffMs;
      backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (!canStreamNow()) {
        wasPausedOrDisconnected = true;
        setStatus('paused');
        return;
      }

      abortActive();
      clearTimer();

      const controller = new AbortController();
      activeController = controller;
      setStatus(hasConnectedOnce ? 'reconnecting' : 'connecting');

      let token = getAccessToken();
      if (!token) {
        token = await ensureFreshAccessToken();
      }
      if (!token || disposed || controller.signal.aborted) {
        if (!disposed && !controller.signal.aborted) {
          scheduleReconnect();
        }
        return;
      }

      try {
        const response = await fetch(resolveApiUrl('/dashboard/stream'), {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${token}`,
            'Cache-Control': 'no-cache',
          },
          credentials: 'include',
          signal: controller.signal,
        });

        if (response.status === 401) {
          const refreshed = await ensureFreshAccessToken();
          if (refreshed && !disposed && !controller.signal.aborted) {
            void connect();
            return;
          }
          scheduleReconnect();
          return;
        }

        if (!response.ok || !response.body) {
          scheduleReconnect();
          return;
        }

        backoffMs = INITIAL_BACKOFF_MS;
        const reconnectedAfterBreak = hasConnectedOnce && wasPausedOrDisconnected;
        hasConnectedOnce = true;
        wasPausedOrDisconnected = false;
        setStatus('connected');

        if (reconnectedAfterBreak) {
          onReconnectRef.current?.();
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!disposed && !controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            const parsed = parseSseBlock(block);
            if (!parsed) continue;
            if (parsed.event === 'dashboard-update') {
              try {
                const payload = JSON.parse(parsed.data) as DashboardStreamEvent;
                onEventRef.current(payload);
              } catch {
                onEventRef.current({ types: ['DASHBOARD_UPDATED'], scopes: ['dashboard'], at: new Date().toISOString() });
              }
            }
          }
        }

        if (!disposed && !controller.signal.aborted) {
          scheduleReconnect();
        }
      } catch {
        if (!disposed && !controller.signal.aborted) {
          scheduleReconnect();
        }
      }
    };

    const handleEnvironmentChange = () => {
      if (canStreamNow()) {
        if (!activeController) {
          backoffMs = INITIAL_BACKOFF_MS;
          void connect();
        }
      } else {
        wasPausedOrDisconnected = true;
        clearTimer();
        abortActive();
        setStatus('paused');
      }
    };

    const unsubscribe = connectionManager.subscribe(() => {
      handleEnvironmentChange();
    });
    window.addEventListener('online', handleEnvironmentChange);
    window.addEventListener('offline', handleEnvironmentChange);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleEnvironmentChange);
    }

    void connect();

    return () => {
      disposed = true;
      clearTimer();
      abortActive();
      unsubscribe();
      window.removeEventListener('online', handleEnvironmentChange);
      window.removeEventListener('offline', handleEnvironmentChange);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleEnvironmentChange);
      }
    };
  }, [enabled]);

  return { status };
}
