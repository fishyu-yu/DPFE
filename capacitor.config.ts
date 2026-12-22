import { KeyboardResize } from "@capacitor/keyboard";
import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "asia.whalenet.dppffe",
  appName: "DPPFFE",
  webDir: "dist",
  backgroundColor: "#171717",
  loggingBehavior: "none",
  android: { allowMixedContent: false },
  ios: { contentInset: "never" },
  server: { cleartext: false },
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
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
