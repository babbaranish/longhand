import { expect, it } from "vitest";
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
