import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";

export function onBackButton(handle: (canGoBack: boolean) => void) {
  if (Capacitor.getPlatform() !== "android") return;
  const listener = App.addListener("backButton", ({ canGoBack }) =>
    handle(canGoBack),
  );
  return () => {
    void listener.then((l) => l.remove());
  };
}

export function exitApp() {
  if (Capacitor.getPlatform() === "android") void App.exitApp();
}
