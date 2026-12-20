import { ArrowDown, ArrowUp } from "lucide-react";
import { IconButton, Switch } from "@/components/ui";
import { TOOLBAR_ITEMS, type Preferences, type ToolbarItem } from "@/lib/types";
import { Section } from "./PageFrame";
import type { SavePreferences } from "./usePreferences";

const LABELS: Record<ToolbarItem, string> = {
  undo: "Undo",
  redo: "Redo",
  block: "Paragraph and heading style",
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  strike: "Strikethrough",
  align: "Text alignment",
  bulletList: "Bulleted list",
  orderedList: "Numbered list",
  blockquote: "Quote",
  sceneBreak: "Scene break",
  link: "Link",
  image: "Image",
  comment: "Comment",
};

export function ToolbarSection({ prefs, save }: { prefs: Preferences; save: SavePreferences }) {
  const shown = prefs.toolbar;
  // Switched-off items follow the shown ones in their default order.
  const rows = [...shown, ...TOOLBAR_ITEMS.filter((item) => !shown.includes(item))];

  function toggle(item: ToolbarItem, on: boolean) {
    void save({ toolbar: on ? [...shown, item] : shown.filter((value) => value !== item) });
  }

  function move(item: ToolbarItem, step: -1 | 1, button: HTMLButtonElement) {
    const index = shown.indexOf(item);
    const target = index + step;
    if (target < 0 || target >= shown.length) return;
    const next = [...shown];
    [next[index], next[target]] = [next[target], next[index]];
    // At the top or bottom the pressed button is disabled, so focus moves to the other one in the row.
    const atEdge = target === 0 || target === shown.length - 1;
    const other = button.closest("li")?.querySelector<HTMLButtonElement>(step < 0 ? "[data-move=down]" : "[data-move=up]");
    const fallback = button.closest("section")?.querySelector<HTMLElement>("h2");
    void save({ toolbar: next });
    if (atEdge) (other && !other.disabled ? other : fallback)?.focus();
  }

  return (
    <Section id="toolbar" title="Toolbar">
      <p className="text-sm text-ink-soft">Choose which buttons show above the page, and their order.</p>
      <ul className="grid">
        {rows.map((item) => {
          const index = shown.indexOf(item);
          const on = index !== -1;
          return (
            <li key={item} className="flex items-center gap-3 border-b border-line py-1">
              <Switch checked={on} onChange={(checked) => toggle(item, checked)} label={LABELS[item]} />
              {on && (
                <div className="flex shrink-0">
                  <IconButton
                    data-move="up"
                    disabled={index === 0}
                    label={`Move up, ${LABELS[item]}`}
                    onClick={(event) => move(item, -1, event.currentTarget)}
                  >
                    <ArrowUp aria-hidden="true" size={18} strokeWidth={1.75} />
                  </IconButton>
                  <IconButton
                    data-move="down"
                    disabled={index === shown.length - 1}
                    label={`Move down, ${LABELS[item]}`}
                    onClick={(event) => move(item, 1, event.currentTarget)}
                  >
                    <ArrowDown aria-hidden="true" size={18} strokeWidth={1.75} />
                  </IconButton>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
