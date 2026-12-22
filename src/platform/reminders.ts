import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { reminderBase, type Reminder } from "./reminderPlan";
import { native, storage } from "./storage";

export const permissionHint =
  "通知权限未开启，请在系统设置 → DPFE → 通知中允许通知。";
export async function allowReminders() {
  if (!native) return false;
  const { display } = await LocalNotifications.requestPermissions();
  return display === "granted";
}

let pending = Promise.resolve();
let generation = 0;
export function replaceReminders(plan: Reminder[]) {
  if (!native || !Capacitor.isPluginAvailable("LocalNotifications"))
    return Promise.resolve();
  const revision = ++generation;
  const work = pending.then(async () => {
    if (revision !== generation) return;
    const { notifications } = await LocalNotifications.getPending();
    const previous = notifications
      .filter((n) => n.id >= reminderBase && n.id < reminderBase + 60)
      .map(({ id }) => ({ id }));
    if (previous.length)
      await LocalNotifications.cancel({ notifications: previous });
    if (!plan.length || revision !== generation) return;
    if ((await LocalNotifications.checkPermissions()).display !== "granted")
      throw Error(permissionHint);
    await LocalNotifications.schedule({ notifications: plan });
  });
  pending = work.catch(() => {});
  return work;
}

export function onReminder(open: (path: string) => void) {
  if (!native || !Capacitor.isPluginAvailable("LocalNotifications")) return;
  const listener = LocalNotifications.addListener(
    "localNotificationActionPerformed",
    ({ notification }) => {
      const route = notification.extra?.route;
      if (
        typeof route === "string" &&
        /^(practice|review|setup\/[\w-]+)$/.test(route)
      )
        open(route);
    },
  );
  return () => {
    void listener.then((l) => l.remove());
  };
}

export interface Preferences {
  times: string[];
  reminders: boolean;
  push?: boolean;
  badge?: boolean;
  haptics?: boolean;
}
export const defaults: Preferences = { times: ["20:00"], reminders: false };
export async function readPreferences(key: string): Promise<Preferences> {
  try {
    const value = await storage.get(key);
    return value ? { ...defaults, ...JSON.parse(value) } : defaults;
  } catch {
    return defaults;
  }
}
export async function savePreferences(key: string, prefs: Preferences) {
  await storage.set(key, JSON.stringify(prefs));
  window.dispatchEvent(new Event("dpfe-preferences"));
}
