import { useEffect } from "react";
import type { Preferences, Theme } from "@/lib/types";
import { Section } from "./PageFrame";
import type { SavePreferences } from "./usePreferences";

const THEME_LABELS: Record<Theme, string> = {
  system: "Match my device",
  light: "Light",
  dark: "Dark",
};

export function AppearanceSection({ prefs, save }: { prefs: Preferences; save: SavePreferences }) {
  // The page follows the saved theme value, so an undone change is undone on screen too.
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
  }, [prefs.theme]);

  function choose(theme: Theme) {
    void save({ theme });
  }

  return (
    <Section id="appearance" title="Appearance">
      <fieldset className="grid gap-3">
        <legend className="mb-3 text-sm font-medium">Theme</legend>
        {Object.entries(THEME_LABELS).map(([theme, label]) => (
          <label key={theme} className="flex items-center gap-3 text-sm max-md:min-h-11">
            <input
              type="radio"
              name="theme"
              value={theme}
              checked={prefs.theme === theme}
              onChange={() => choose(theme as Theme)}
            />
            {label}
          </label>
        ))}
      </fieldset>
    </Section>
  );
}
