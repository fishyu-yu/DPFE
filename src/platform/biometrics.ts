import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { secureStorage } from "./secureStorage";
import { native } from "./storage";

const key = (scope: string) => `dpfe-gate:${scope}`;
export const gateEnabled = async (scope: string) =>
  native && (await secureStorage.get(key(scope))) === "1";

export async function authenticate() {
  if (!native || !Capacitor.isPluginAvailable("BiometricAuthNative"))
    throw Error("当前设备不支持生物识别");
  const { BiometricAuth, AndroidBiometryStrength } =
    await import("@aparajita/capacitor-biometric-auth");
  const available = await BiometricAuth.checkBiometry();
  if (
    !available.isAvailable ||
    (Capacitor.getPlatform() === "android" &&
      !available.strongBiometryIsAvailable)
  )
    throw Error("请先在系统中设置可用的面容或指纹");
  try {
    await BiometricAuth.authenticate({
      reason: "验证身份以打开 DPFE",
      androidTitle: "解锁 DPFE",
      cancelTitle: "取消",
      iosFallbackTitle: "使用账号密码",
      allowDeviceCredential: false,
      androidBiometryStrength: AndroidBiometryStrength.strong,
    });
  } catch {
    throw Error("未能验证身份，请重试或使用账号密码。");
  }
}

export async function setGate(scope: string, enabled: boolean) {
  if (!native) return;
  if (enabled) {
    await authenticate();
    await secureStorage.set(key(scope), "1");
  } else await secureStorage.remove(key(scope));
  window.dispatchEvent(new CustomEvent("dpfe-gate", { detail: enabled }));
}

export function watchIdle(lock: () => void) {
  let left: number | undefined;
  function change(active: boolean) {
    if (!active) {
      left ??= Date.now();
      document.documentElement.classList.add("appPrivate");
      return;
    }
    if (left !== undefined && Date.now() - left >= 300000) lock();
    left = undefined;
    document.documentElement.classList.remove("appPrivate");
  }
  const visibility = () => change(!document.hidden);
  const state = App.addListener("appStateChange", ({ isActive }) =>
    change(isActive),
  );
  document.addEventListener("visibilitychange", visibility);
  return () => {
    document.removeEventListener("visibilitychange", visibility);
    document.documentElement.classList.remove("appPrivate");
    void state.then((handle) => handle.remove()).catch(() => {});
  };
}
