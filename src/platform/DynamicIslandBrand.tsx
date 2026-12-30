import { useLayoutEffect, useRef, useState } from "react";
import { LoadingMark } from "../common";

const islandInsets = [59, 62, 68];

export function DynamicIslandBrand() {
  const area = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useLayoutEffect(() => {
    const element = area.current!;
    const viewport = window.visualViewport;
    const update = () => {
      setVisible(
        islandInsets.includes(element.offsetHeight) &&
          (!viewport || Math.abs(viewport.scale - 1) < 0.01),
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    viewport?.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      viewport?.removeEventListener("resize", update);
    };
  }, []);

  return (
    <div className="iosStatusArea" ref={area} aria-hidden="true">
      {visible && (
        <span className="dynamicIslandBrand">
          <LoadingMark />
          DPFE
        </span>
      )}
    </div>
  );
}
