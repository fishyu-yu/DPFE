import { GlassSwitch } from "@zakisheriff/liquid-glass";
import "@zakisheriff/liquid-glass/styles.css";
import { useSyncExternalStore } from "react";
import type { ComponentProps } from "react";

export default function IOSSwitch(props: ComponentProps<typeof GlassSwitch>) {
  const { dark } = useSyncExternalStore(
    window.studyTheme.subscribe,
    window.studyTheme.getSnapshot,
  );
  return (
    <span className="switchTarget row" data-theme={dark ? "dark" : "light"}>
      <GlassSwitch {...props} tint="var(--teal)" />
    </span>
  );
}
