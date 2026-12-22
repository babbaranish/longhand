import { expect, it } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/types";
import { preferencesUpdate } from "@/lib/validation";
import { withDefaults } from "@/server/services/preferences";

it("underlines while writing for accounts that never chose, and for new ones", () => {
  expect(withDefaults({}).underlineChecks).toBe(true);
  expect(withDefaults({ theme: "dark", shortcuts: { search: "Mod-k" } as never }).underlineChecks).toBe(true);
  expect(withDefaults({ underlineChecks: false }).underlineChecks).toBe(false);
});

it("gives old accounts the key for the card next to the keys they changed", () => {
  const { shortcuts } = withDefaults({ shortcuts: { search: "Mod-k" } as never });
  expect(shortcuts).toMatchObject({ search: "Mod-k", checkWord: "Mod-'" });
});

it("accepts the choice from the settings page and nothing else", () => {
  expect(preferencesUpdate.parse({ underlineChecks: false })).toEqual({ underlineChecks: false });
  expect(preferencesUpdate.safeParse({ underlineChecks: "no" }).success).toBe(false);
});

it("keeps the line in the middle only when the writer turns it on", () => {
  expect(DEFAULT_PREFERENCES.typewriterScroll).toBe(false);
  expect(withDefaults({}).typewriterScroll).toBe(false);
  expect(preferencesUpdate.parse({ typewriterScroll: true })).toEqual({ typewriterScroll: true });
  expect(preferencesUpdate.safeParse({ typewriterScroll: "yes" }).success).toBe(false);
  expect(preferencesUpdate.safeParse({ typewriterScroll: null }).success).toBe(false);
});

it("makes no copies in the folder until the writer chooses how often", () => {
  expect(DEFAULT_PREFERENCES.folderBackupHours).toBe(0);
  expect(withDefaults({}).folderBackupHours).toBe(0);
  for (const folderBackupHours of [0, 6, 12, 24, 168]) {
    expect(preferencesUpdate.parse({ folderBackupHours })).toEqual({ folderBackupHours });
  }
  for (const folderBackupHours of [1, -1, "24", null, 48]) {
    expect(preferencesUpdate.safeParse({ folderBackupHours }).success).toBe(false);
  }
});

it("gives an old saved row both new settings at their defaults", () => {
  const old = { theme: "dark", underlineChecks: false, dailyGoal: 300 } as const;
  expect(withDefaults(old)).toMatchObject({ ...old, typewriterScroll: false, folderBackupHours: 0 });
});
