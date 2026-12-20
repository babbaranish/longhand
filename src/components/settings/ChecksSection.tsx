import { Button, Switch } from "@/components/ui";
// Imported from rules, not the index, so the checker itself stays out of this page's bundle.
import { ruleName } from "@/lib/checks/rules";
import { display } from "@/lib/editor/shortcuts";
import type { Preferences } from "@/lib/types";
import { Section } from "./PageFrame";
import { focusTargetAfter } from "./focus";
import type { SavePreferences } from "./usePreferences";

export function ChecksSection({ prefs, save }: { prefs: Preferences; save: SavePreferences }) {
  return (
    <Section id="checks" title="Writing checks">
      <div className="grid gap-1">
        <Switch
          label="Underline while I write"
          checked={prefs.underlineChecks}
          onChange={(underlineChecks) => void save({ underlineChecks })}
          aria-describedby="underline-hint"
        />
        <p id="underline-hint" className="text-sm text-ink-soft">
          Marks spelling, grammar and repeated words. Click a marked word for suggestions, or press{" "}
          {display(prefs.shortcuts.checkWord)} with the cursor in it. On a phone, words are only marked while the checks panel
          is open, to save memory.
        </p>
      </div>
      <ListBlock
        title="Personal dictionary"
        empty="No words yet. Words you add to the dictionary appear here."
        items={prefs.dictionary}
        onRemove={(word) => void save({ dictionary: prefs.dictionary.filter((item) => item !== word) })}
      />
      <ListBlock
        title="Turned-off rules"
        empty="No rules are turned off. Rules you switch off in the checks panel appear here."
        items={prefs.ignoredRules}
        label={ruleName}
        onRemove={(rule) => void save({ ignoredRules: prefs.ignoredRules.filter((item) => item !== rule) })}
      />
    </Section>
  );
}

function ListBlock({
  title,
  empty,
  items,
  label = (item) => item,
  onRemove,
}: {
  title: string;
  empty: string;
  items: string[];
  label?: (item: string) => string;
  onRemove: (item: string) => void;
}) {
  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-medium">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-ink-soft">{empty}</p>
      ) : (
        <ul className="grid">
          {items.map((item) => (
            <li key={item} className="flex items-center justify-between gap-4 border-b border-line py-2 text-sm">
              <span className="min-w-0 break-words">{label(item)}</span>
              <Button
                variant="quiet"
                size="sm"
                aria-label={`Remove ${label(item)}`}
                onClick={(event) => {
                  const next = focusTargetAfter(event.currentTarget.closest("li"));
                  onRemove(item);
                  next?.focus();
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
