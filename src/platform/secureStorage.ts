import { native } from "./storage";

// Web uses a same-origin session cookie. Never store tokens in the browser.
export const secureStorage = {
  async get(key: string) {
    if (!native) return null;
    const { SecureStorage } =
      await import("@aparajita/capacitor-secure-storage");
    const value = await SecureStorage.get(key, false, false);
    return typeof value === "string" ? value : null;
  },
  async set(key: string, value: string) {
    if (!native) return;
    const { SecureStorage, KeychainAccess } =
      await import("@aparajita/capacitor-secure-storage");
    await SecureStorage.set(
      key,
      value,
      false,
      false,
      KeychainAccess.whenUnlockedThisDeviceOnly,
    );
  },
  async remove(key: string) {
    if (!native) return;
    const { SecureStorage } =
      await import("@aparajita/capacitor-secure-storage");
    await SecureStorage.removeItem(key);
  },
};
