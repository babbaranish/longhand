import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import {
  CLOTHS, ENTRY_KINDS, NODE_KINDS, PROJECT_STATUSES, PROJECT_TYPES, SECTIONS, VERSION_KINDS,
} from "@/lib/types";

const folder = new URL("../drizzle/", import.meta.url);
const sql = readdirSync(folder)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(new URL(name, folder), "utf8"))
  .join("\n");

/** The values a constraint allows. The last definition counts, so a later migration can replace it. */
function allowed(constraint: string) {
  const found = [...sql.matchAll(new RegExp(`ADD CONSTRAINT "${constraint}" CHECK \\("\\w+" IN \\(([^)]*)\\)\\)`, "g"))];
  return [...(found.at(-1)?.[1] ?? "").matchAll(/'([^']*)'/g)].map((match) => match[1]).sort();
}

// A value added to types.ts without a migration would be refused by the database when saving.
it.each([
  ["projects_type_check", PROJECT_TYPES],
  ["projects_status_check", PROJECT_STATUSES],
  ["projects_cloth_check", CLOTHS],
  ["nodes_section_check", SECTIONS],
  ["nodes_kind_check", NODE_KINDS],
  ["document_versions_kind_check", VERSION_KINDS],
  ["entries_kind_check", ENTRY_KINDS],
])("%s allows the same values as types.ts", (constraint, values) => {
  expect(allowed(constraint)).toEqual([...values].sort());
});
