import { StatusBar, Style } from "@capacitor/status-bar";
import { native } from "./storage";

export function statusBar(dark: boolean) {
  if (native)
    void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(
      console.warn,
    );
}
