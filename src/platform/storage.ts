import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";

export const native = Capacitor.isNativePlatform();

export const ios = native && Capacitor.getPlatform() === "ios";

export const storage = {
  async get(key: string) {
    return native
      ? (await Preferences.get({ key })).value
      : localStorage.getItem(key);
  },
  async set(key: string, value: string) {
    if (native) await Preferences.set({ key, value });
    else localStorage.setItem(key, value);
  },
};
