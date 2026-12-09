import { describe, expect, it, vi } from 'vitest';
import { createWsWatchdog, type WsDownInfo } from '../src/bot/ws-watchdog';

function harness(initial = 'reconnecting') {
  let state: string | undefined = initial;
  let now = 1_000_000;
  const restarts: WsDownInfo[] = [];
  const wd = createWsWatchdog({
    getStatus: () => (state === undefined ? undefined : { state, reconnectAttempts: 3 }),
    graceMs: 300_000,
    intervalMs: 0, // manual check() only
    now: () => now,
    onRestart: (info) => restarts.push(info),
  });
  return {
    wd,
    restarts,
    setState: (next: string | undefined) => { state = next; },
    advance: (ms: number) => { now += ms; },
  };
}

describe('WS watchdog', () => {
  it('does not restart while connected, and resets a pending down episode', () => {
    const h = harness('reconnecting');
    h.advance(200_000);
    expect(h.wd.check()).toBeUndefined();
    h.setState('connected');
    expect(h.wd.check()).toBeUndefined();
    h.advance(200_000);
    expect(h.wd.check()).toBeUndefined();
    expect(h.restarts).toHaveLength(0);
    h.wd.stop();
  });

  it('restarts once after reconnecting exceeds the grace window', () => {
    const h = harness('reconnecting');
    expect(h.wd.check()).toBeUndefined(); // first poll arms downSince
    h.advance(299_999);
    expect(h.wd.check()).toBeUndefined();
    h.advance(1);
    expect(h.wd.check()).toMatchObject({ state: 'reconnecting', downMs: 300_000 });
    expect(h.restarts).toHaveLength(1);
    // Never fires twice for the same episode.
    h.advance(600_000);
    expect(h.wd.check()).toBeUndefined();
    expect(h.restarts).toHaveLength(1);
    h.wd.stop();
  });

  it('treats a terminal failed state the same way, then recovers for a new episode', () => {
    const h = harness('failed');
    expect(h.wd.check()).toBeUndefined(); // arms downSince
    h.advance(300_000);
    expect(h.wd.check()).toMatchObject({ state: 'failed' });
    expect(h.restarts).toHaveLength(1);
    h.setState('connected');
    h.wd.check();
    h.setState('reconnecting');
    expect(h.wd.check()).toBeUndefined(); // arm the new episode
    h.advance(300_000);
    expect(h.wd.check()).toMatchObject({ state: 'reconnecting' });
    expect(h.restarts).toHaveLength(2);
    h.wd.stop();
  });

  it('ignores idle/connecting/unknown (startup/transitions) and a missing status', () => {
    for (const state of ['idle', 'connecting', undefined]) {
      const h = harness(state);
      h.advance(600_000);
      expect(h.wd.check()).toBeUndefined();
      expect(h.restarts).toHaveLength(0);
      h.wd.stop();
    }
  });

  it('can be disabled with graceMs=0', () => {
    const onRestart = vi.fn();
    const wd = createWsWatchdog({
      getStatus: () => ({ state: 'reconnecting' }),
      graceMs: 0,
      intervalMs: 0,
      now: () => 1_000_000,
      onRestart,
    });
    expect(wd.check()).toBeUndefined();
    expect(onRestart).not.toHaveBeenCalled();
    wd.stop();
  });
});
