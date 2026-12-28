import { useEffect, useEffectEvent } from "react";
import { native } from "./storage";

function excluded(target: Element, root: HTMLElement, horizontal: boolean) {
  if (
    target.closest(
      "input,textarea,select,a,button,[role=dialog],[contenteditable],.studyChat,.codeLab,.chat,pre,.tableScroll,.katex,.katex-display,.quizBar,.quizActions,.tabs",
    )
  )
    return true;
  for (
    let el: Element | null = target;
    el && el !== root;
    el = el.parentElement
  ) {
    const style = getComputedStyle(el);
    if (
      horizontal &&
      el.scrollWidth > el.clientWidth + 1 &&
      /auto|scroll/.test(style.overflowX)
    )
      return true;
    if (
      !horizontal &&
      el.scrollHeight > el.clientHeight + 1 &&
      /auto|scroll/.test(style.overflowY)
    )
      return true;
  }
  return false;
}

// Lock the axis only after intent is clear. iOS edge navigation and native scrolling win ties.
function track(
  root: HTMLElement,
  horizontal: boolean,
  accept: (direction: number) => boolean,
  commit: (direction: number) => void,
) {
  let origin: Touch | undefined;
  let offset = 0,
    started = 0,
    tracking = false;
  let targets: HTMLElement[] = [];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  function cancel() {
    for (const el of targets) {
      el.style.transition = reduce.matches
        ? "none"
        : "transform 175ms cubic-bezier(.2,.85,.25,1.05)";
      el.style.removeProperty("transform");
    }
    root.removeAttribute("data-pull");
    targets = [];
    origin = undefined;
    tracking = false;
    offset = 0;
  }
  function begin(e: TouchEvent) {
    cancel();
    if (
      e.touches.length !== 1 ||
      !(e.target instanceof Element) ||
      excluded(e.target, root, horizontal) ||
      (!horizontal && scrollY > 0) ||
      document.querySelector('[role="dialog"]')
    )
      return;
    const p = e.touches[0];
    if (
      p.clientX < 24 ||
      p.clientX > innerWidth - 24 ||
      window.visualViewport?.scale !== 1
    )
      return;
    origin = p;
    started = performance.now();
  }
  function move(e: TouchEvent) {
    if (!origin) return;
    if (
      e.touches.length !== 1 ||
      !e.cancelable ||
      !document.getSelection()?.isCollapsed
    )
      return cancel();
    const dx = e.touches[0].clientX - origin.clientX,
      dy = e.touches[0].clientY - origin.clientY;
    const distance = horizontal ? dx : dy;
    if (!tracking) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return;
      if (
        Math.abs(distance) < 1.45 * Math.abs(horizontal ? dy : dx) ||
        (!horizontal && (dy < 0 || scrollY > 0))
      )
        return cancel();
      targets = horizontal
        ? [
            ...root.querySelectorAll<HTMLElement>(
              ":scope > .stem,:scope > .options,:scope > .feedback,:scope > .readingItem,:scope > .examMaterial,:scope > .quizMeta",
            ),
          ]
        : [root];
      tracking = true;
    }
    e.preventDefault();
    offset = distance;
    const amount = horizontal
      ? distance * (accept(Math.sign(distance)) ? 1 : 0.18)
      : Math.min(65, Math.max(0, distance) * 0.42);
    if (!horizontal)
      root.dataset.pull = distance >= 88 ? "松开刷新" : "下拉刷新";
    for (const el of targets) {
      el.style.transition = "none";
      el.style.transform = horizontal
        ? `translate3d(${amount}px,0,0)`
        : `translate3d(0,${amount}px,0)`;
    }
  }
  function end() {
    const speed = Math.abs(offset) / Math.max(1, performance.now() - started);
    const direction = Math.sign(offset);
    const enough = horizontal
      ? Math.abs(offset) >= Math.min(110, innerWidth * 0.24) ||
        (speed > 0.6 && Math.abs(offset) > 42)
      : offset >= 88;
    const completed = tracking && enough && accept(direction);
    cancel();
    if (completed) commit(direction);
  }
  root.addEventListener("touchstart", begin, { passive: true });
  root.addEventListener("touchmove", move, { passive: false });
  root.addEventListener("touchend", end);
  root.addEventListener("touchcancel", cancel);
  return () => {
    cancel();
    root.removeEventListener("touchstart", begin);
    root.removeEventListener("touchmove", move);
    root.removeEventListener("touchend", end);
    root.removeEventListener("touchcancel", cancel);
  };
}
export function useQuestionSwipe(
  enabled: boolean,
  position: number,
  count: number,
  jump: (pos: number) => void,
) {
  const navigate = useEffectEvent((direction: number) =>
    jump(position - direction),
  );
  useEffect(() => {
    if (!native || !enabled) return;
    const root = document.querySelector<HTMLElement>(".quizMain");
    if (root)
      return track(
        root,
        true,
        (d) => position - d >= 0 && position - d < count,
        (d) => navigate(d),
      );
  }, [enabled, position, count]);
}
export function usePullToRefresh(
  enabled: boolean,
  route: string,
  reload: () => Promise<void>,
) {
  const run = useEffectEvent(reload);
  useEffect(() => {
    if (!native || !enabled || !["home", "courses"].includes(route)) return;
    const root = document.querySelector<HTMLElement>("main");
    let busy = false;
    if (root)
      return track(
        root,
        false,
        () => !busy,
        () => {
          busy = true;
          void run().finally(() => {
            busy = false;
          });
        },
      );
  }, [enabled, route]);
}
