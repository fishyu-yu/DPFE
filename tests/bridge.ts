import { test as base, type Page } from "@playwright/test";

export const test = base.extend({
  request: async ({ page, request }, use) => {
    await use(request);
    await page.unrouteAll({ behavior: "wait" });
  },
});

export async function bridge(page: Page, pair: object | null = null) {
  await page.route(
    "https://api.github.com/repos/fishyu-yu/DPFE/releases/latest",
    (r) => r.abort(),
  );
  await page.addInitScript((session) => {
    const plugins: Record<string, string[]> = {
      Preferences: ["get", "set"],
      BiometricAuthNative: ["checkBiometry", "internalAuthenticate"],
      SecureStorage: [
        "internalGetItem",
        "internalSetItem",
        "internalRemoveItem",
      ],
      DPFEUpdate: ["install"],
      Share: ["share"],
      Keyboard: ["addListener"],
      App: ["addListener", "getLaunchUrl"],
      AppLauncher: ["openUrl"],
      StatusBar: ["setStyle"],
      SplashScreen: ["hide"],
      Haptics: ["impact"],
      LocalNotifications: [
        "getPending",
        "removeListener",
        "schedule",
        "cancel",
        "addListener",
        "requestPermissions",
        "checkPermissions",
      ],
      Filesystem: [
        "readdir",
        "writeFile",
        "readFile",
        "rename",
        "deleteFile",
        "rmdir",
      ],
      DPFEWidget: ["update", "setBadge"],
      DPFEInbox: ["peek", "discard", "addListener"],
    };
    const files = new Map<string, string>();
    const calls: { plugin: string; method: string; args: any }[] = [];
    const events: Record<string, (args: any) => void> = {};
    const device = {
      calls,
      events,
      granted: false,
      share: undefined as unknown,
    };
    Object.assign(window, {
      androidBridge: {},
      device,
      Capacitor: {
        PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({
          name,
          methods: methods.map((name) => ({
            name,
            rtype: name === "addListener" ? "callback" : "promise",
          })),
        })),
        nativeCallback(
          _plugin: string,
          _method: string,
          opts: any,
          callback: (args: any) => void,
        ) {
          events[opts.eventName] = callback;
          return "id";
        },
        async nativePromise(plugin: string, method: string, args: any = {}) {
          calls.push({ plugin, method, args });
          if (plugin === "AppLauncher") return { completed: true };
          if (plugin === "DPFEInbox") {
            if (method === "discard") device.share = undefined;
            return device.share ?? {};
          }
          if (plugin === "BiometricAuthNative") {
            if (method === "checkBiometry")
              return { isAvailable: true, strongBiometryIsAvailable: true };
            if (!device.granted) throw Error("cancelled");
            return {};
          }
          if (!session && plugin === "SecureStorage") {
            const key = args.prefixedKey;
            if (method === "internalSetItem")
              sessionStorage.setItem(key, args.data);
            if (method === "internalRemoveItem") sessionStorage.removeItem(key);
            return { data: sessionStorage.getItem(key), success: true };
          }
          if (
            session &&
            plugin === "SecureStorage" &&
            String(args.prefixedKey).includes("dpfe-gate:")
          )
            return {
              data: JSON.stringify(Reflect.get(session, "locked") ? "1" : "0"),
            };
          if (plugin === "SecureStorage")
            return { data: JSON.stringify(JSON.stringify(session)) };
          if (plugin === "Preferences") {
            if (method === "set") localStorage.setItem(args.key, args.value);
            return { value: localStorage.getItem(args.key) ?? null };
          }
          if (plugin === "Filesystem") {
            if (method === "writeFile") {
              files.set(args.path, args.data);
              return { uri: `file:///cache/${args.path}` };
            }
            if (method === "rename") {
              files.set(args.to, files.get(args.from)!);
              files.delete(args.from);
            }
            if (method === "deleteFile") files.delete(args.path);
            if (method === "readFile") return { data: files.get(args.path) };
            if (method === "readdir") return { files: [] };
          }
          if (plugin === "LocalNotifications") {
            if (method === "getPending") return { notifications: [] };
            return { display: device.granted ? "granted" : "denied" };
          }
          return {};
        },
      },
    });
  }, pair);
}

export async function defaultSite(
  page: Page,
  request: import("@playwright/test").APIRequestContext,
) {
  await bridge(page);
  await page.route("https://exam.f1shyu.com/**", async (route) => {
    const response = await request.get(new URL(route.request().url()).pathname);
    return route.fulfill({
      json: await response.json(),
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
}

export async function simulateIOS(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, {
      androidBridge: undefined,
      webkit: { messageHandlers: { bridge: {} } },
    });
  });
}
