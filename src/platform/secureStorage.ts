import { native } from "./storage";

// Only a Web tab connected to another origin needs tokens. Same-origin Web uses sid.
export const secureStorage = {
  async get(key: string) {
    if (!native) return sessionStorage.getItem(key);
    const { SecureStorage } =
      await import("@aparajita/capacitor-secure-storage");
    const value = await SecureStorage.get(key, false, false);
    return typeof value === "string" ? value : null;
  },
  async set(key: string, value: string) {
    if (!native) return sessionStorage.setItem(key, value);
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
    if (!native) return sessionStorage.removeItem(key);
    const { SecureStorage } =
      await import("@aparajita/capacitor-secure-storage");
    await SecureStorage.removeItem(key);
  },
};
