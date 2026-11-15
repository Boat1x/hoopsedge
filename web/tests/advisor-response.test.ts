import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { privateJsonResponse } from '@/lib/advisor/response';

describe('private advisor JSON transport', () => {
  it('streams every record of a >7 MB Unicode payload in bounded chunks without changing JSON', async () => {
    const value = { records: Array.from({ length: 2678 }, (_, index) => ({
      id: `selection:${index}`, label: 'Jokić — Montréal 東京 🏀',
      source: 'snapshot:é🏀東京'.repeat(180),
      quotes: [{ id: `quote:${index}`, price: -110, quotedAt: '2026-11-15T15:43:38Z' }],
    })) };
    const serialized = JSON.stringify(value), expectedBytes = new TextEncoder().encode(serialized);
    expect(expectedBytes.byteLength).toBeGreaterThan(7_000_000);
    const response = privateJsonResponse(value, 202);
    expect(response.status).toBe(202);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(response.headers.has('content-length')).toBe(false);
    expect(response.headers.has('content-encoding')).toBe(false);
    const reader = response.body!.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
    let actual = '', chunks = 0, size = 0;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      expect(chunk.byteLength).toBeGreaterThan(0);
      expect(chunk.byteLength).toBeLessThanOrEqual(64 * 1024);
      actual += decoder.decode(chunk, { stream: true });
      size += chunk.byteLength; chunks++;
    }
    actual += decoder.decode();
    expect(chunks).toBe(Math.ceil(expectedBytes.byteLength / (64 * 1024)));
    expect(chunks).toBeGreaterThan(100);
    expect(size).toBe(expectedBytes.byteLength);
    expect(actual).toBe(serialized);
    expect(JSON.parse(actual)).toEqual(value);
    expect(await privateJsonResponse(value).json()).toEqual(value);
  });

  it('pulls only when consumed and stops immediately on cancellation', async () => {
    const enqueue = vi.spyOn(ReadableStreamDefaultController.prototype, 'enqueue');
    try {
      const response = privateJsonResponse({ records: 'é🏀'.repeat(200_000) });
      await Promise.resolve();
      expect(enqueue).not.toHaveBeenCalled();
      const reader = response.body!.getReader();
      expect((await reader.read()).value?.byteLength).toBe(64 * 1024);
      await Promise.resolve();
      expect(enqueue).toHaveBeenCalledTimes(1);
      await reader.cancel();
      expect(await reader.read()).toEqual({ done: true, value: undefined });
      expect(enqueue).toHaveBeenCalledTimes(1);
    } finally { enqueue.mockRestore(); }
  });

  it('keeps small and error responses ordinary JSON with the same privacy headers', async () => {
    const normalJson = vi.spyOn(Response, 'json');
    try {
      const response = privateJsonResponse({ error: 'Sign in first.' }, 401);
      expect(normalJson).toHaveBeenCalledTimes(1);
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('content-type')).toBe('application/json');
      expect(await response.json()).toEqual({ error: 'Sign in first.' });
      expect(() => privateJsonResponse(undefined)).toThrow(TypeError);
    } finally { normalJson.mockRestore(); }
  });
});
