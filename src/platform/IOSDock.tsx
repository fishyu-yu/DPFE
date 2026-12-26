import { GlassNav } from "@zakisheriff/liquid-glass";
import "@zakisheriff/liquid-glass/styles.css";
import type { LucideIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

// Cutouts keep the details legible when the lens magnifies the solid glyphs.
const filled: Record<string, string> = {
  home: "M2 10Q2 9 3 8L10.6 1.8Q12 .7 13.4 1.8L21 8Q22 9 22 10V20Q22 22 20 22H15V15Q15 14 14 14H10Q9 14 9 15V22H4Q2 22 2 20Z",
  courses:
    "M2 4Q2 2 4 2H6V22H4Q2 22 2 20ZM7.6 2H10Q11 2 11 3V21Q11 22 10 22H7.6ZM12 4L16 2.5L22 20L18 21.5Z",
  quick:
    "M1 4Q1 2 3 2H7Q10 2 11 4V22Q9 20 6 20H3Q1 20 1 18ZM13 4Q14 2 17 2H21Q23 2 23 4V18Q23 20 21 20H18Q15 20 13 22ZM14 11L17 14L22 9L20.7 7.7L17 11.4L15.3 9.7Z",
  review:
    "M4 4Q4 1 7 1H19Q21 1 21 3V21Q21 23 19 23H7Q4 23 4 20V19H2V17H4V15H2V13H4V11H2V9H4V7H2V5H4ZM14 3V21H15.6V3ZM17 7H21V8.6H17ZM17 12H21V13.6H17ZM17 17H21V18.6H17Z",
  settings:
    "M6.5 7.2a5.5 5.5 0 1 1 11 0a5.5 5.5 0 1 1-11 0M2.8 21Q2.8 14 12 14Q21.2 14 21.2 21Q21.2 22 20 22H4Q2.8 22 2.8 21Z",
};

const simplify = matchMedia(
  "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more)",
);
function subscribe(listener: () => void) {
  simplify.addEventListener("change", listener);
  return () => simplify.removeEventListener("change", listener);
}

export default function IOSDock({
  tabs,
  active,
  page,
  dark,
  navigate,
}: {
  tabs: [string, string, LucideIcon][];
  active: string;
  page: string;
  dark: boolean;
  navigate: (path: string) => void;
}) {
  const simple = useSyncExternalStore(subscribe, () => simplify.matches);
  const section = ["square", "catalog"].includes(active)
    ? "courses"
    : ["admin", "leaderboard", "tutor"].includes(active)
      ? "settings"
      : active;
  const index = Math.max(
    0,
    tabs.findIndex(([path]) => path === section),
  );
  const selected = tabs[index][0];
  if (simple)
    return (
      <div className="simpleDock">
        {tabs.map(([path, label, Icon]) => (
          <button
            key={path}
            className={path === selected ? "navlink active" : "navlink"}
            aria-current={path === selected ? "page" : undefined}
            onClick={() => navigate(path)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
    );
  return (
    <div
      data-theme={dark ? "dark" : "light"}
      onClickCapture={(event) => {
        // GlassNav omits onChange for a reselected tab. Its root may still be one level up.
        if (
          page !== selected &&
          (event.target as Element).closest(
            '[role="tab"][aria-selected="true"]',
          )
        )
          navigate(selected);
      }}
    >
      <GlassNav
        aria-label="主导航"
        activeIndex={index}
        onChange={(next) => navigate(tabs[next][0])}
        items={tabs.map(([path, label, Icon]) => ({
          label,
          icon: <Icon />,
          activeIcon: (
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={filled[path]} fillRule="evenodd" />
            </svg>
          ),
        }))}
      />
    </div>
  );
}
