"use client";
import type { Preferences } from "@/lib/types";
import { AppearanceSection } from "./AppearanceSection";
import { ChecksSection } from "./ChecksSection";
import { GoalSection } from "./GoalSection";
import { PageFrame, type SectionLink } from "./PageFrame";
import { SaveStatus } from "./SaveStatus";
import { SecuritySection } from "./SecuritySection";
import { ShortcutsSection } from "./ShortcutsSection";
import { ToolbarSection } from "./ToolbarSection";
import { usePreferences } from "./usePreferences";
import { WritingSection } from "./WritingSection";

const SECTIONS: SectionLink[] = [
  { id: "appearance", label: "Appearance" },
  { id: "writing", label: "Writing" },
  { id: "toolbar", label: "Toolbar" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "goal", label: "Daily goal" },
  { id: "checks", label: "Writing checks" },
  { id: "security", label: "Security" },
];

export function SettingsForm({ initial }: { initial: Preferences }) {
  const { prefs, save, preview, state } = usePreferences(initial);

  return (
    <PageFrame backHref="/" backLabel="Back to shelf" title="Settings" sections={SECTIONS}>
      <SaveStatus state={state} />
      <AppearanceSection prefs={prefs} save={save} />
      <WritingSection prefs={prefs} save={save} preview={preview} />
      <ToolbarSection prefs={prefs} save={save} />
      <ShortcutsSection prefs={prefs} save={save} />
      <GoalSection prefs={prefs} save={save} />
      <ChecksSection prefs={prefs} save={save} />
      <SecuritySection />
    </PageFrame>
  );
}
