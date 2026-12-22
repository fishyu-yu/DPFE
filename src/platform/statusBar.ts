import { StatusBar, Style } from "@capacitor/status-bar";
import { SplashScreen } from "@capacitor/splash-screen";
import { native } from "./storage";

export function statusBar(dark: boolean) {
  if (native)
    void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(
      console.warn,
    );
}

export function hideSplash() {
  if (!native) return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      void SplashScreen.hide().catch(console.warn);
    }),
  );
}
