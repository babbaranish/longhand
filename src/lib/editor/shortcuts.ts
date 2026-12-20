import type { ShortcutAction } from "@/lib/types";

/** The parts of a KeyboardEvent a shortcut depends on. React's keyboard events fit too. */
export interface KeyPress {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  getModifierState?(key: "AltGraph"): boolean;
}

interface Parsed {
  key: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

const CODES: Record<string, string> = {
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";",
  Quote: "'", Backquote: "`", Comma: ",", Period: ".", Slash: "/", Space: "Space",
};
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn", "Dead", "Process", "Unidentified"]);

const onMac = () => typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);

function parse(keys: string, mac: boolean): Parsed {
  const parts = keys.split(/-(?!$)/);
  const key = parts.pop() ?? "";
  const held = parts.map((part) => part.toLowerCase());
  const has = (...names: string[]) => names.some((name) => held.includes(name));
  return {
    key: key === " " ? "Space" : key.length === 1 ? key.toLowerCase() : key,
    meta: has("cmd", "meta") || (mac && has("mod")),
    ctrl: has("ctrl", "control") || (!mac && has("mod")),
    alt: has("alt", "option"),
    shift: has("shift"),
  };
}

/** The key without what Shift or Option does to it: Option and N types a tilde on a Mac, but the key is still N. */
function baseKey({ key, code }: KeyPress): string {
  if (/^[a-z]$/i.test(key)) return key.toLowerCase();
  const physical = /^Key([A-Z])$/.exec(code)?.[1].toLowerCase() ?? /^Digit(\d)$/.exec(code)?.[1] ?? CODES[code];
  return physical ?? (key.length === 1 ? key.toLowerCase() : key);
}

export function matches(event: KeyPress, keys: string, mac = onMac()): boolean {
  if (!keys || event.getModifierState?.("AltGraph")) return false;
  const wanted = parse(keys, mac);
  return (
    event.metaKey === wanted.meta &&
    event.ctrlKey === wanted.ctrl &&
    event.altKey === wanted.alt &&
    event.shiftKey === wanted.shift &&
    (baseKey(event) === wanted.key || event.key === wanted.key)
  );
}

/** Null while only modifiers are down, and for keys a writer needs for typing. */
export function fromEvent(event: KeyPress, mac = onMac()): string | null {
  const key = baseKey(event);
  if (!key || MODIFIER_KEYS.has(key) || event.getModifierState?.("AltGraph")) return null;
  if (!event.metaKey && !event.ctrlKey && !/^F\d+$/.test(key)) return null;
  const mod = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  return [mod && "Mod", other && (mac ? "Ctrl" : "Meta"), event.altKey && "Alt", event.shiftKey && "Shift", key]
    .filter(Boolean)
    .join("-");
}

export function display(keys: string, mac = onMac()): string {
  if (!keys) return "";
  const { key, meta, ctrl, alt, shift } = parse(keys, mac);
  const name = key.length === 1 ? key.toUpperCase() : key.replace(/^Arrow/, "");
  if (mac) return [meta && "⌘", ctrl && "⌃", alt && "⌥", shift && "⇧", name].filter(Boolean).join("");
  return [ctrl && "Ctrl", meta && "Win", alt && "Alt", shift && "Shift", name].filter(Boolean).join("+");
}

/** The action that already uses these keys. Leave out the action being changed before asking. */
export function findConflict(keys: string, shortcuts: Partial<Record<ShortcutAction, string>>): ShortcutAction | null {
  const same = (other: string) => JSON.stringify(parse(other, onMac())) === JSON.stringify(parse(keys, onMac()));
  const found = Object.entries(shortcuts).find(([, used]) => used && same(used));
  return (found?.[0] as ShortcutAction | undefined) ?? null;
}
