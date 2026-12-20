import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");
const tokens = Object.fromEntries(
  [...css.matchAll(/--([\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)].map((m) => [m[1], [m[2], m[3]]]),
);

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** What the workspace fades to while the writer types. */
const calm = Number(/\[data-calm\][^{]*\{\s*opacity: ([\d.]+)/.exec(readFileSync("src/components/workspace/workspace.module.css", "utf8"))?.[1]);
/** The colour on screen when something with this opacity lies on `ground`. */
function faded(hex: string, ground: string, opacity: number) {
  const mixed = [1, 3, 5].map((i) => {
    const [top, below] = [hex, ground].map((c) => parseInt(c.slice(i, i + 2), 16));
    return Math.round(top * opacity + below * (1 - opacity)).toString(16).padStart(2, "0");
  });
  return `#${mixed.join("")}`;
}

const surfaces = ["desk", "rail", "page", "raised"];
const pairs: [string, string, number][] = [
  ...surfaces.flatMap((s): [string, string, number][] => [
    ["ink", s, 4.5], ["ink-soft", s, 4.5], ["green", s, 4.5], ["danger", s, 4.5], ["line-strong", s, 3],
  ]),
  ["green-ink", "green", 4.5], ["danger-ink", "danger", 4.5],
  ...["green-wash", "danger-wash", "mark", "mark-active", "comment", "insert", "remove"].map(
    (s): [string, string, number] => ["ink", s, 4.5],
  ),
  ["comment-line", "page", 3], ["comment-line", "comment", 3],
  ["green", "green-wash", 4.5], ["danger", "danger-wash", 4.5],
  ...["check-spelling", "check-grammar", "check-style"].map((t): [string, string, number] => [t, "page", 3]),
  ...["bottle", "oxblood", "navy", "ochre", "plum", "slate"].map(
    (c): [string, string, number] => [`cloth-${c}-ink`, `cloth-${c}`, 4.5],
  ),
];

describe.each([["light", 0], ["dark", 1]] as const)("%s theme", (_name, i) => {
  it.each(pairs)("%s on %s is at least %s", (fg, bg, min) => {
    expect(contrast(tokens[fg][i], tokens[bg][i])).toBeGreaterThanOrEqual(min);
  });

  // The top bar lies on the desk, the panels on the rail, and the toolbar on the page or, on a phone, on the rail.
  it.each(["desk", "rail", "page"])("ink on %s is at least 4.5 while the writer types", (bg) => {
    expect(contrast(faded(tokens.ink[i], tokens[bg][i], calm), tokens[bg][i])).toBeGreaterThanOrEqual(4.5);
  });
});
