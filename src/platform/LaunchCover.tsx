import { SplashScreen } from "@capacitor/splash-screen";
import { useLayoutEffect, useRef, useState } from "react";
import { LoadingMark } from "../common";

async function reveal(cover: HTMLElement) {
  const logo = cover.querySelector(".loadingMark")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const target = Array.from(
    document.querySelectorAll<HTMLImageElement>(".brand img:not(.customLogo)"),
  ).find((img) => img.getBoundingClientRect().width > 0);
  cover.style.pointerEvents = "none";
  if (reduced) return;
  if (!target) {
    await cover.animate(
      { opacity: [1, 0] },
      { duration: 150, fill: "forwards" },
    ).finished;
    return;
  }
  const from = logo.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  const duration = 400;
  const fade = [{ opacity: 1 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }];
  target.animate(
    [{ opacity: 0 }, { opacity: 0, offset: 0.75 }, { opacity: 1 }],
    { duration },
  );
  logo.animate(fade, { duration, fill: "forwards" });
  cover
    .querySelector(".launchBackdrop")!
    .animate([{ opacity: 1 }, { opacity: 1, offset: 0.16 }, { opacity: 0 }], {
      duration,
      fill: "forwards",
    });
  await logo.animate(
    {
      transform: [
        "translate(0, 0) scale(1)",
        `translate(${dx}px, ${dy}px) scale(${to.width / from.width})`,
      ],
    },
    { duration, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" },
  ).finished;
}

export function LaunchCover() {
  const [done, setDone] = useState(false);
  const [slow, setSlow] = useState(false);
  const cover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-launching", "");
    let frame: number, limit: number, hint: number;
    const observer = new MutationObserver(ready);
    function stopWaiting() {
      observer.disconnect();
      clearTimeout(hint);
      clearTimeout(limit);
      cancelAnimationFrame(frame);
    }
    function show() {
      stopWaiting();
      void reveal(cover.current!)
        .catch(console.warn)
        .finally(() => {
          root.removeAttribute("data-launching");
          setDone(true);
        });
    }
    function ready() {
      // The inner Suspense boundary can still be loading the initial route.
      if (
        !document.querySelector(
          "#root > .loadingRegion > .regionContent > .wait, main > .loadingRegion > .regionContent > .wait",
        )
      )
        show();
    }
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        void SplashScreen.hide({ fadeOutDuration: 0 })
          .catch(console.warn)
          .finally(() => {
            cover.current?.classList.add("launched");
          });
        hint = window.setTimeout(() => setSlow(true), 1600);
        limit = window.setTimeout(show, 8000);
        observer.observe(document.getElementById("root")!, {
          childList: true,
          subtree: true,
        });
        ready();
      });
    });
    return () => {
      stopWaiting();
      root.removeAttribute("data-launching");
    };
  }, []);
  if (done) return null;
  return (
    <div
      className="launchCover"
      ref={cover}
      role="status"
      aria-label="正在启动"
    >
      <div className="launchBackdrop">{slow && <span>正在连接…</span>}</div>
      <LoadingMark />
    </div>
  );
}
