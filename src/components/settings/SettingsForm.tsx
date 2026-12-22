"use client";
import { BackupSection } from "@/components/backup/BackupSection";
import { SaveStatus } from "@/components/ui";
import type { Preferences } from "@/lib/types";
import { AppearanceSection } from "./AppearanceSection";
import { ChecksSection } from "./ChecksSection";
import { GoalSection } from "./GoalSection";
import { PageFrame, type SectionLink } from "./PageFrame";
import { SecuritySection } from "./SecuritySection";
import { ShortcutsSection } from "./ShortcutsSection";
import { ToolbarSection } from "./ToolbarSection";
import { usePreferences } from "./usePreferences";
import { WritingSection } from "./WritingSection";

const SECTIONS: SectionLink[] = [
  { id: "appearance", label: "Appearance" },
  { id: "writing", label: "Writing" },
  { id: "backup", label: "Backup" },
  { id: "toolbar", label: "Toolbar" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "checks", label: "Writing checks" },
  { id: "goal", label: "Daily goal" },
  { id: "security", label: "Security" },
];

export function SettingsForm({ initial }: { initial: Preferences }) {
  const { prefs, save, preview, saveInfo } = usePreferences(initial);

  return (
    <PageFrame
      backHref="/"
      backLabel="Back to shelf"
      title="Settings"
      sections={SECTIONS}
      // Why a change was undone gets a line of its own here, instead of being cut off.
      status={
        <SaveStatus info={saveInfo} className="flex-wrap py-1 *:data-reason:basis-full *:data-reason:whitespace-normal" />
      }
    >
      <AppearanceSection prefs={prefs} save={save} />
      <WritingSection prefs={prefs} save={save} preview={preview} />
      <BackupSection prefs={prefs} save={save} />
      <ToolbarSection prefs={prefs} save={save} />
      <ShortcutsSection prefs={prefs} save={save} />
      <ChecksSection prefs={prefs} save={save} />
      <GoalSection prefs={prefs} save={save} />
      <SecuritySection />
    </PageFrame>
  );
}
