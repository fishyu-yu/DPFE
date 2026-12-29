import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import type { StudySummary } from "./reminderPlan";
import { native } from "./storage";

const widget = registerPlugin<{
  update(summary: StudySummary): Promise<void>;
  setBadge(options: { count: number }): Promise<void>;
}>("DPFEWidget");
const signedOut: StudySummary = {
  loggedIn: false,
  day: "",
  goal: 0,
  wrong: 0,
  done: 0,
  exam: "",
};
let updates = Promise.resolve();
export function updateWidget(summary = signedOut, badge = false) {
  if (!native || !Capacitor.isPluginAvailable("DPFEWidget"))
    return Promise.resolve();
  const value = summary.loggedIn ? summary : signedOut;
  updates = updates.then(async () => {
    await Promise.allSettled([
      widget.update(value),
      widget.setBadge({ count: badge ? (value.due?.[0] ?? value.wrong) : 0 }),
    ]);
  });
  return updates;
}
let handledLaunch = false;
export function observeWidget(
  open: (path: string) => void,
  refresh: () => void,
) {
  if (!native || !Capacitor.isPluginAvailable("App")) return;
  let disposed = false;
  function route({ url }: { url: string }) {
    if (disposed) return;
    if (url === "dpfe://open/home") open("home");
    else if (url === "dpfe://open/review") open("review");
  }
  const links = App.addListener("appUrlOpen", route);
  const state = App.addListener("appStateChange", refresh);
  if (!handledLaunch) {
    handledLaunch = true;
    void App.getLaunchUrl()
      .then((value) => {
        if (value) route(value);
      })
      .catch(() => {});
  }
  return () => {
    disposed = true;
    for (const l of [links, state])
      void l.then((h) => h.remove()).catch(() => {});
  };
}
