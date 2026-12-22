import { Keyboard } from "@capacitor/keyboard";
import { native } from "./storage";
let installed = false;

export function installKeyboard(): void {
  if (installed) return;
  installed = true;

  const root = document.documentElement;
  const viewport = window.visualViewport;
  const touch = matchMedia("(pointer: coarse)");
  let width = window.innerWidth;
  let restingHeight = window.innerHeight;
  let frame = 0;

  function update() {
    frame = 0;
    // Pinch zoom also shrinks the visual viewport; don't reflow around it.
    if (viewport && Math.abs(viewport.scale - 1) > 0.01) return;
    if (width !== window.innerWidth) {
      width = window.innerWidth;
      restingHeight = window.innerHeight;
    }
    const height = viewport?.height ?? window.innerHeight;
    const editing = document.activeElement?.matches(
      'input:not([readonly]), textarea:not([readonly]), [contenteditable="true"]',
    );
    // Android may resize the whole WebView. Only lift fixed controls by the
    // part still covered, accounting for Safari panning to the focused field.
    const covered = window.innerHeight - height;
    const open =
      (editing || root.hasAttribute("data-keyboard-open")) &&
      (covered > 100 || (touch.matches && restingHeight - height > 100));
    root.toggleAttribute("data-keyboard-open", open);
    if (open) {
      const inset = Math.max(0, covered - (viewport?.offsetTop ?? 0));
      root.style.setProperty("--keyboard-inset", `${inset}px`);
      root.style.setProperty("--visible-height", `${height}px`);
    } else {
      if (!editing) restingHeight = window.innerHeight;
      root.style.removeProperty("--keyboard-inset");
      root.style.removeProperty("--visible-height");
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  if (native) {
    void Keyboard.addListener("keyboardDidShow", schedule);
    void Keyboard.addListener("keyboardDidHide", schedule);
  }
  window.addEventListener("resize", schedule);
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  document.addEventListener("focusin", schedule);
  document.addEventListener("focusout", schedule);
  document.addEventListener("contextmenu", (event) => {
    if (!touch.matches || !(event.target instanceof Element)) return;
    if (event instanceof PointerEvent && event.pointerType === "mouse") return;
    // Keep the native copy/paste menu wherever CSS opts back into selection.
    if (getComputedStyle(event.target).userSelect === "none")
      event.preventDefault();
  });
}
