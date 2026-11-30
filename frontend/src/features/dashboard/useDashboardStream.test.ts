import { describe, expect, it } from 'vitest';
import { parseSseBlock } from './useDashboardStream';

describe('parseSseBlock', () => {
  it('parsea eventos SSE con nombre y JSON payload', () => {
    const raw = 'id: evt-1\nevent: dashboard-update\ndata: {"types":["SALE_CREATED"],"scopes":["dashboard","sales"],"at":"2026-11-27T00:00:00Z"}';
    const parsed = parseSseBlock(raw);
    expect(parsed).toEqual({
      event: 'dashboard-update',
      data: '{"types":["SALE_CREATED"],"scopes":["dashboard","sales"],"at":"2026-11-27T00:00:00Z"}',
    });
  });

  it('ignora comentarios heartbeat sin data', () => {
    expect(parseSseBlock(': keepalive')).toBeNull();
  });

  it('concatena múltiples líneas data según estándar SSE', () => {
    const raw = 'event: connected\ndata: {"status":\ndata: "connected"}';
    expect(parseSseBlock(raw)).toEqual({
      event: 'connected',
      data: '{"status":\n"connected"}',
    });
  });
});
