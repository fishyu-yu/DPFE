import { useEffect } from "react";
import { api } from "./store";

const idleAfter = 120_000;
let pending = Promise.resolve();

export function flushClock() {
  return pending;
}

export function usePracticeClock(user: string | undefined, course: string) {
  useEffect(() => {
    if (!user) return;
    const tab = Array.from(crypto.getRandomValues(new Uint32Array(3))).join(
      "-",
    );
    let last = performance.now(),
      activeUntil = last + idleAfter,
      active = !document.hidden;

    function send(milliseconds: number, online: boolean) {
      const data = { user, milliseconds, tab, course: online ? course : null };
      pending = pending.then(async () => {
        try {
          await api("state/practice", data, undefined, {
            keepalive: true,
            signal: AbortSignal.timeout(5000),
          });
        } catch {
          // A missed pulse must not block answer sync or count offline time twice.
        }
      });
    }
    function pulse(stop = false) {
      if (!active) return;
      const now = performance.now();
      const delta = Math.floor(Math.min(now, activeUntil) - last);
      active = !stop && now < activeUntil;
      send(Math.max(0, Math.min(delta, 30_000)), active);
      last = now;
    }
    function activity() {
      if (document.hidden) return;
      const now = performance.now();
      if (now >= activeUntil) pulse(true);
      if (!active) {
        last = now;
        active = true;
        send(0, true);
      }
      activeUntil = now + idleAfter;
    }
    function visibility() {
      if (document.hidden) pulse(true);
      else activity();
    }
    if (active) send(0, true);
    const timer = window.setInterval(pulse, 15_000);
    const events = ["keydown", "pointerdown", "scroll", "input"];
    for (const event of events)
      window.addEventListener(event, activity, {
        capture: true,
        passive: true,
      });
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearInterval(timer);
      for (const event of events)
        window.removeEventListener(event, activity, true);
      document.removeEventListener("visibilitychange", visibility);
      pulse(true);
    };
  }, [user, course]);
}
