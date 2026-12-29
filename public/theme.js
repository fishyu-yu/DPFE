// Run before styles and the app bundle, including on the login page.
window.studyTheme = (() => {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const key = "themeMode";
  const listeners = new Set();
  function read() {
    try {
      // The old app wrote light even when the user had never chosen a theme.
      const mode = localStorage.getItem(key);
      if (mode === "dark" || mode === "light") return mode;
      if (!mode && localStorage.theme === "dark") return "dark";
    } catch {}
    return "system";
  }
  let snapshot;
  function apply(mode) {
    const dark = mode === "system" ? system.matches : mode === "dark";
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    document.documentElement.style.backgroundColor = dark ? "#111110" : "#ffffff";
    document.querySelector('meta[name="theme-color"]').content = dark
      ? "#111110"
      : "#ffffff";
    snapshot = { mode, dark };
    listeners.forEach((listener) => listener());
  }
  apply(read());
  system.addEventListener("change", () => {
    if (snapshot.mode === "system") apply("system");
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) apply(read());
  });
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    set(mode) {
      apply(mode);
      try {
        localStorage.setItem(key, mode);
      } catch {}
    },
  };
})();
