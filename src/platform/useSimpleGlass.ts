import { useSyncExternalStore } from "react";
const simplify = matchMedia(
  "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more)",
);
function subscribe(listener: () => void) {
  simplify.addEventListener("change", listener);
  return () => simplify.removeEventListener("change", listener);
}

export function useSimpleGlass() {
  return useSyncExternalStore(subscribe, () => simplify.matches);
}
