// Unsent book details edits, kept in this browser per book. Each copy holds the text and the server value it was
// based on, so a newer edit from another device is never silently overwritten.
import type { Patch } from "./draft-queue";

export interface CopyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

const PREFIX = "longhand:details-copies:";

/** localStorage, or nothing when the browser has none. */
export function browserStorage(): CopyStorage {
  const none: CopyStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, keys: () => [] };
  if (typeof localStorage === "undefined") return none;
  return {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Storage can be full or turned off. The page still saves while it is open.
      }
    },
    removeItem: (key) => localStorage.removeItem(key),
    keys: () => Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? "").filter(Boolean),
  };
}

export interface Copy {
  patch: Patch;
  /** The server value of the field when the edit was made. */
  base: unknown;
  /** What the text is, in words, for fields that LABELS does not know. */
  label?: string;
}
export type Copies = Record<string, Copy>;

const LABELS: Record<string, string> = {
  title: "Title",
  subtitle: "Subtitle",
  genre: "Genre",
  description: "Short description",
  synopsis: "Synopsis",
  targetWords: "Target words",
  "frontMatter.author": "Author",
  "frontMatter.copyright": "Copyright",
  "frontMatter.dedication": "Dedication",
  "frontMatter.acknowledgements": "Acknowledgements",
};

/** Text set aside until the writer decides has a name of its own, so typing in the field does not replace it. */
const ASIDE = /^aside:\d+:/;
/** The field a copy belongs to, also when it was set aside. */
export const fieldOf = (name: string) => name.replace(ASIDE, "");

const key = (projectId: string) => `${PREFIX}${projectId}`;

export function readCopies(storage: CopyStorage, projectId: string): Copies {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key(projectId)) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Copies) : {};
  } catch {
    return {};
  }
}

function writeCopies(storage: CopyStorage, projectId: string, copies: Copies) {
  if (Object.keys(copies).length === 0) storage.removeItem(key(projectId));
  else storage.setItem(key(projectId), JSON.stringify(copies));
}

/** The copy store for one book. `serverValue` gives the value a new copy is based on, `labelOf` its name in words. */
export function keepCopies(
  storage: CopyStorage, projectId: string, serverValue: (name: string) => unknown, labelOf?: (name: string) => string,
) {
  return {
    write(name: string, patch: Patch) {
      const copies = readCopies(storage, projectId);
      const label = copies[name]?.label ?? labelOf?.(name);
      writeCopies(storage, projectId, { ...copies, [name]: { patch, base: serverValue(name) ?? null, label } });
    },
    clear(name: string) {
      const copies = readCopies(storage, projectId);
      delete copies[name];
      writeCopies(storage, projectId, copies);
    },
    /** Moves a field's copy aside and returns its new name. There can be several for one field. */
    setAside(name: string): string {
      if (ASIDE.test(name)) return name;
      const { [name]: copy, ...copies } = readCopies(storage, projectId);
      // By the clock, so names also differ in a browser that stores nothing.
      let n = Date.now();
      while (`aside:${n}:${name}` in copies) n += 1;
      const aside = `aside:${n}:${name}`;
      if (copy) writeCopies(storage, projectId, { ...copies, [aside]: copy });
      return aside;
    },
  };
}

export interface RestorePlan {
  /** Copies the server already matches. Removed. */
  drop: string[];
  /** Copies the server still has the base of. Sent. */
  send: { name: string; value: unknown }[];
  /** Copies the server changed to something else, and those set aside before. Shown to the writer, not sent. */
  conflict: { name: string; value: unknown }[];
}

export function planRestore(copies: Copies, serverValue: (name: string) => unknown): RestorePlan {
  const plan: RestorePlan = { drop: [], send: [], conflict: [] };
  for (const [name, copy] of Object.entries(copies)) {
    const value = valueOfPatch(name, copy.patch);
    const current = serverValue(fieldOf(name)) ?? null;
    if (sameValue(current, value)) plan.drop.push(name);
    else if (!ASIDE.test(name) && sameValue(current, copy.base)) plan.send.push({ name, value });
    else plan.conflict.push({ name, value });
  }
  return plan;
}

/** Plain text of every unsent copy, for the writer to download before signing out. */
export function copiesText(storage: CopyStorage): string {
  const entries: string[] = [];
  for (const storedKey of storage.keys()) {
    if (!storedKey.startsWith(PREFIX)) continue;
    const copies = readCopies(storage, storedKey.slice(PREFIX.length));
    for (const [name, copy] of Object.entries(copies)) {
      const value = valueOfPatch(name, copy.patch);
      entries.push(`${copy.label ?? LABELS[fieldOf(name)] ?? fieldOf(name)}\n${value == null ? "" : String(value)}`);
    }
  }
  return entries.join("\n\n");
}

export function hasCopies(storage: CopyStorage): boolean {
  return storage.keys().some((storedKey) => storedKey.startsWith(PREFIX));
}

/** Removes every book's copies. Other stored data is left alone. */
export function clearAllCopies(storage: CopyStorage) {
  for (const storedKey of storage.keys()) {
    if (storedKey.startsWith(PREFIX)) storage.removeItem(storedKey);
  }
}

/** The value a PATCH body carries for one field. */
export function valueOfPatch(name: string, patch: Patch): unknown {
  const [head, sub] = fieldOf(name).split(".");
  return head === "frontMatter" ? (patch.frontMatter as Record<string, unknown> | undefined)?.[sub] : patch[head];
}

/** The fields a PATCH body sets, as names like "title" or "frontMatter.author", with their values. */
export function valuesIn(patch: Patch): [string, unknown][] {
  return Object.entries(patch).flatMap(([head, value]) =>
    head === "frontMatter" && value && typeof value === "object"
      ? Object.entries(value as Record<string, unknown>).map(([sub, inner]) => [`frontMatter.${sub}`, inner] as [string, unknown])
      : [[head, value] as [string, unknown]],
  );
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
