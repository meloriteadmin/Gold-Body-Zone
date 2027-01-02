import { useEffect, useRef } from 'react';

/**
 * Runs a polling callback on an interval while the browser tab is visible.
 * Pauses automatically when `document.hidden` is true, and invokes the
 * callback immediately when the tab becomes visible again.
 */
export function useVisibilityPoll(callback, intervalMs, enabled = true) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled || !intervalMs || intervalMs <= 0) return undefined;

    let timer = null;

    const start = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          callbackRef.current();
        }
      }, intervalMs);
    };

    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        callbackRef.current();
        start();
      }
    };

    if (!document.hidden) {
      start();
    }

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [intervalMs, enabled]);
}
