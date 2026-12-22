import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from "@capacitor/core";
import { App } from "@capacitor/app";
import { native } from "./storage";

export type SharedItem = {
  id: string;
  text?: string;
  image?: string;
  type?: string;
};
const inbox = registerPlugin<{
  peek(): Promise<Partial<SharedItem> | undefined>;
  discard(options: { id: string }): Promise<void>;
  addListener(
    name: "available",
    callback: () => void,
  ): Promise<PluginListenerHandle>;
}>("DPFEInbox");
const supported = native && Capacitor.isPluginAvailable("DPFEInbox");
export async function readShared() {
  if (!supported) return;
  const value = await inbox.peek();
  if (!value?.id) return;
  if (value.text && value.text.length <= 200000)
    return { id: value.id, text: value.text };
  if (
    value.image &&
    value.image.length <= 4000000 &&
    (value.type === "image/png" || value.type === "image/jpeg")
  )
    return { id: value.id, image: value.image, type: value.type };
}
export async function discardShared(id: string) {
  if (supported) await inbox.discard({ id });
}
export function sharedImage(item: SharedItem) {
  if (!item.image || !item.type) throw Error("没有图片");
  const bytes = Uint8Array.from(atob(item.image), (s) => s.charCodeAt(0));
  return new File(
    [bytes],
    item.type === "image/png" ? "分享图片.png" : "分享图片.jpg",
    { type: item.type },
  );
}
export function observeShares(receive: (value: SharedItem) => void) {
  if (!supported) return;
  let disposed = false;
  const check = () =>
    void readShared()
      .then((value) => {
        if (value && !disposed) receive(value);
      })
      .catch(() => {});
  const active = App.addListener("appStateChange", (s) => {
    if (s.isActive) check();
  });
  const available = inbox.addListener("available", check);
  check();
  return () => {
    disposed = true;
    for (const l of [active, available])
      void l.then((h) => h.remove()).catch(() => {});
  };
}
