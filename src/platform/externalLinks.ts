import { AppLauncher } from "@capacitor/app-launcher";
import { native } from "./storage";

export function installExternalLinks(report: (message: string) => void) {
  if (!native) return;
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const link = event.target.closest("a[href]");
    if (!(link instanceof HTMLAnchorElement)) return;
    const url = new URL(link.href);
    if (url.protocol === location.protocol && url.host === location.host)
      return;
    event.preventDefault();
    if (!["https:", "http:", "mailto:", "tel:"].includes(url.protocol)) return;
    const failed = () => report("无法打开外部链接");
    void AppLauncher.openUrl({ url: url.href })
      .then(({ completed }) => {
        if (!completed) failed();
      })
      .catch(failed);
  });
}
