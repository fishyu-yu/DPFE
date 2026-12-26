import { Capacitor, registerPlugin } from "@capacitor/core";

const dock = registerPlugin<{
  sync(options: {
    visible: boolean;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    selected?: number;
    labels?: string[];
    dark?: boolean;
  }): Promise<{ visible: boolean }>;
}>("DPFEGlassDock");

// The DOM owns routing and safe-area layout. UIKit sits above the WebView,
// so it must yield to portals, the keyboard and the launch cover.
export function attachGlassDock(nav: HTMLElement | null) {
  if (!nav || !Capacitor.isPluginAvailable("DPFEGlassDock")) return;
  const root = document.documentElement;
  const buttons = Array.from(nav.querySelectorAll("button"));
  const labels = buttons.map((button) => button.textContent ?? "");
  const opaque = matchMedia(
    "(prefers-reduced-transparency: reduce), (prefers-contrast: more)",
  );
  const blocked = () =>
    root.hasAttribute("data-launching") ||
    root.hasAttribute("data-keyboard-open") ||
    opaque.matches ||
    document.querySelector('[role="dialog"], [role="menu"]') ||
    !nav.getClientRects().length;
  let revision = 0;
  const sync = () => {
    const id = ++revision;
    const { x, y, width, height } = nav.getBoundingClientRect();
    const options = blocked()
      ? { visible: false }
      : {
          visible: true,
          x,
          y,
          width,
          height,
          labels,
          dark: root.classList.contains("dark"),
          selected: buttons.findIndex((b) => b.classList.contains("active")),
        };
    void dock.sync(options).then(
      (result) => {
        if (id === revision) nav.toggleAttribute("data-glass", result.visible);
      },
      () => {
        if (id === revision) nav.removeAttribute("data-glass");
      },
    );
  };
  function select(event: Event) {
    if (!blocked())
      buttons[(event as Event & { index: number }).index]?.click();
  }
  const changes = new MutationObserver(sync);
  changes.observe(root, {
    attributeFilter: ["class", "data-keyboard-open", "data-launching"],
  });
  changes.observe(nav, { subtree: true, attributeFilter: ["class"] });
  changes.observe(document.body, { childList: true });
  const size = new ResizeObserver(sync);
  size.observe(nav);
  opaque.addEventListener("change", sync);
  window.addEventListener("resize", sync);
  window.addEventListener("dpfe-dock", select);
  return () => {
    ++revision;
    changes.disconnect();
    size.disconnect();
    opaque.removeEventListener("change", sync);
    window.removeEventListener("resize", sync);
    window.removeEventListener("dpfe-dock", select);
    void dock.sync({ visible: false }).catch(console.warn);
  };
}
