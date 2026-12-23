import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { version } from "../../package.json";
import { native, storage } from "./storage";
import { permissionHint } from "./reminders";

declare const __FCM_CONFIGURED__: boolean;
const official = "https://exam.f1shyu.com";
const platform = Capacitor.getPlatform();
const supported =
  native &&
  Capacitor.isPluginAvailable("PushNotifications") &&
  (platform === "ios" || (platform === "android" && __FCM_CONFIGURED__));
const destinations: Record<string, string> = {
  import_completed: "import",
  report_resolved: "settings",
  correction_resolved: "settings",
  announcement: "home",
};
const key = "dpfe-installation";
export function canPush(origin: string, platforms?: string[]) {
  return (
    supported && origin === official && platforms?.includes(platform) === true
  );
}
export async function askPushPermission() {
  if (
    !supported ||
    (await PushNotifications.requestPermissions()).receive !== "granted"
  )
    throw Error(permissionHint);
}

let active = 0;
export async function stopPush() {
  active++;
  if (supported && (await storage.get(key)))
    await PushNotifications.unregister().catch(() => {});
}
export async function deviceId() {
  let installation_id = await storage.get(key);
  if (!installation_id) {
    installation_id = Array.from(
      crypto.getRandomValues(new Uint8Array(16)),
      (n) => n.toString(16).padStart(2, "0"),
    ).join("");
    await storage.set(key, installation_id);
  }
  return { platform, installation_id };
}

export function watchPush(
  origin: string,
  platforms: string[] | undefined,
  register: (body: object) => Promise<void>,
  show: (message: string) => void,
  open: (page: string) => void,
) {
  if (!canPush(origin, platforms)) return;
  const id = ++active;
  const listeners: PluginListenerHandle[] = [];
  let disposed = false;
  const valid = () => !disposed && active === id;
  const failed = () => {
    if (valid()) show("服务器通知注册失败，请检查权限和网络后重试");
  };
  function track(p: Promise<PluginListenerHandle>) {
    return p.then((handle) => {
      if (!valid()) void handle.remove();
      else listeners.push(handle);
    });
  }
  async function setup() {
    const device = await deviceId();
    if (!valid()) return;
    if ((await PushNotifications.checkPermissions()).receive !== "granted") {
      if (valid()) show(permissionHint);
      return;
    }
    await Promise.all([
      track(
        PushNotifications.addListener("registration", ({ value }) => {
          if (valid())
            void register({
              ...device,
              token: value,
              app_version: version,
            }).catch(failed);
        }),
      ),
      track(PushNotifications.addListener("registrationError", failed)),
      track(
        PushNotifications.addListener(
          "pushNotificationReceived",
          (notification) => {
            if (valid() && Object.hasOwn(destinations, notification.data?.type))
              show(notification.body || "收到新的站点通知");
          },
        ),
      ),
      track(
        PushNotifications.addListener(
          "pushNotificationActionPerformed",
          ({ notification }) => {
            const type = notification.data?.type;
            if (valid() && Object.hasOwn(destinations, type))
              open(destinations[type]);
          },
        ),
      ),
    ]);
    if (valid()) await PushNotifications.register();
  }
  void setup().catch(failed);
  return () => {
    disposed = true;
    for (const handle of listeners) void handle.remove();
  };
}
