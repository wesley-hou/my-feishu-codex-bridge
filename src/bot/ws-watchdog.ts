export interface WsDownInfo {
  state: string;
  downMs: number;
  reconnectAttempts?: number;
}

export interface WsWatchdogOptions {
  /** Current SDK connection status (undefined before the WS client exists). */
  getStatus: () => { state?: string; reconnectAttempts?: number } | undefined;
  /** Called at most once, after the connection has been down for {@link graceMs}. */
  onRestart: (info: WsDownInfo) => void;
  /** How long reconnecting/failed is tolerated. 0 disables the watchdog. */
  graceMs?: number;
  /** Poll interval. */
  intervalMs?: number;
  now?: () => number;
}

export interface WsWatchdog {
  /** Evaluate once (exported for tests); returns the restart info when it fired. */
  check(): WsDownInfo | undefined;
  stop(): void;
}

const DEFAULT_GRACE_MS = 5 * 60_000;
const DEFAULT_INTERVAL_MS = 30_000;

/**
 * Restart-on-stale-connection guard.
 *
 * The SDK reconnects internally, but after a macOS sleep / network change it can
 * sit in `reconnecting` forever while still trying stale IPs. The process stays
 * alive, so launchd KeepAlive never restarts it. This watchdog treats a
 * sustained reconnecting/failed state as unrecoverable and asks the host to
 * recycle the process (graceful shutdown → launchd starts a fresh one).
 *
 * Only `reconnecting` / `failed` count: `idle` / `connecting` cover startup and
 * short blips, and `connected` resets the timer. The callback fires once per
 * down episode.
 */
export function createWsWatchdog(opts: WsWatchdogOptions): WsWatchdog {
  const graceMs = opts.graceMs ?? DEFAULT_GRACE_MS;
  const intervalMs = opts.intervalMs ?? DEFAULT_INTERVAL_MS;
  const now = opts.now ?? Date.now;
  let downSince: number | undefined;
  let fired = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const check = (): WsDownInfo | undefined => {
    if (graceMs <= 0) return undefined;
    const status = opts.getStatus();
    const state = status?.state;

    if (state === 'connected') {
      downSince = undefined;
      fired = false;
      return undefined;
    }
    if (state !== 'reconnecting' && state !== 'failed') {
      // idle/connecting/unknown: startup or a transition, not a proven stall.
      downSince = undefined;
      return undefined;
    }

    downSince ??= now();
    const downMs = now() - downSince;
    if (fired || downMs < graceMs) return undefined;

    fired = true;
    const info: WsDownInfo = {
      state,
      downMs,
      reconnectAttempts: status?.reconnectAttempts,
    };
    opts.onRestart(info);
    return info;
  };

  if (graceMs > 0 && intervalMs > 0) {
    timer = setInterval(check, intervalMs);
    timer.unref();
  }

  return {
    check,
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}
