import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

type Theme = "dark" | "light";

function initialTheme(): Theme {
  const savedTheme = window.localStorage.getItem("cmp-theme");
  return savedTheme === "light" ? "light" : "dark";
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem("cmp-theme", theme);
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#171918" : "#F4F2ED");
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: theme === "dark" ? Style.Light : Style.Dark }).catch(() => undefined);
      void StatusBar.setBackgroundColor({ color: theme === "dark" ? "#171918" : "#F4F2ED" }).catch(() => undefined);
    }
  }, [theme]);

  const nextTheme = theme === "dark" ? "light" : "dark";
  const accessibleName = theme === "dark"
    ? "Dark mode is on. Switch to light mode."
    : "Light mode is on. Switch to dark mode.";

  return (
    <button
      aria-label={accessibleName}
      aria-pressed={theme === "dark"}
      className={`cmp-icon-button cmp-theme-toggle ${className}`.trim()}
      onClick={() => setTheme(nextTheme)}
      title={`Switch to ${nextTheme} mode`}
      type="button"
    >
      {theme === "dark" ? <Moon aria-hidden="true" size={17} /> : <Sun aria-hidden="true" size={17} />}
    </button>
  );
}
