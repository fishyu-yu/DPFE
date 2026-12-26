import { KeyboardResize } from "@capacitor/keyboard";
import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.f1shyu.dpfe",
  appName: "DPFE",
  webDir: "dist",
  backgroundColor: "#171717",
  loggingBehavior: "none",
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    contentInset: "never",
    webContentsDebuggingEnabled: false,
  },
  server: { cleartext: false },
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
      launchFadeOutDuration: 100,
      backgroundColor: "#171717ff",
      showSpinner: false,
    },
    Keyboard: {
      resize: KeyboardResize.Native,
      resizeOnFullScreen: true,
      autoBackdropColor: "dom",
    },
    SystemBars: {
      insetsHandling: "native",
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
