"use client";

import { useId, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { EntryLinks, linkable } from "@/components/panels/EntryLinks";
import { Button, Field, Input, Textarea } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { api } from "@/lib/api";
import { errorMessage, fieldLabel, type DraftState, type EntryDraft, type FieldKey } from "@/lib/entry-draft";
import type { Asset, Entry, EntryData, TreeNode } from "@/lib/types";
import { Portrait } from "./Portrait";

type TextKey = Exclude<keyof EntryData, "portraitAssetId" | "category">;

const SECTIONS: { title: string; fields: TextKey[] }[] = [
  { title: "Basic information", fields: ["age", "role"] },
  { title: "Physical appearance", fields: ["appearance"] },
  { title: "Personality", fields: ["personality"] },
  { title: "Background", fields: ["background"] },
  { title: "Relationships", fields: ["relationships"] },
  { title: "Character development", fields: ["motivation", "strengths", "weaknesses", "development"] },
];
const ONE_LINE: TextKey[] = ["age", "role"];

export const fieldId = (key: FieldKey) => `entry-${key}`;
export const entryName = ({ title, kind }: Entry) => title.trim() || `Untitled ${kind}`;
export const entryTime = (at: string) => new Date(at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

const label = "text-sm font-medium text-ink";
const linkLook = "underline decoration-line-strong underline-offset-4 hover:text-ink touch:min-h-11 touch:min-w-11";
const prose = "font-serif text-base leading-relaxed break-words whitespace-pre-wrap text-ink";
/** A section with one field is named by that field's label, which then looks like the heading it has when reading. */
const asHeading = "[&_label]:font-serif [&_label]:text-lg [&_label]:font-normal";

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="font-serif text-lg text-ink">{title}</h2>
      {children}
    </section>
  );
}

/** Empty parts take one quiet line. Each name starts editing at that part. */
function Missing({ words, parts, onAdd }: { words: string; parts: { title: string; field: FieldKey }[]; onAdd(field: FieldKey): void }) {
  if (parts.length === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-soft">
      {words}
      {parts.map(({ title, field }, at) => (
        <span key={title}>
          <button
            type="button"
            aria-label={`Add ${title.toLowerCase()}`}
            onClick={() => onAdd(field)}
            className={linkLook}
          >
            {title}
          </button>
          {at < parts.length - 1 && ","}
        </span>
      ))}
    </p>
  );
}

function Details({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-6 gap-y-2 text-sm">{children}</dl>;
}
const Detail = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-ink-soft">{name}</dt>
    <dd className="min-w-0 break-words text-ink">{children}</dd>
  </>
);

function Links({ entry, nodes, onOpen }: { entry: Entry; nodes: TreeNode[]; onOpen?(nodeId: string): void }) {
  return (
    <ul className="flex flex-col gap-1 font-serif">
      {linkable(nodes).filter((node) => entry.nodeIds.includes(node.id)).map(({ id, title }) => (
        <li key={id}>
          {onOpen ? (
            <button type="button" onClick={() => onOpen(id)} className={`max-w-full text-left break-words ${linkLook}`}>{title || "Untitled"}</button>
          ) : (
            title || "Untitled"
          )}
        </li>
      ))}
    </ul>
  );
}

const hasLinks = (entry: Entry, nodes: TreeNode[]) => linkable(nodes).some((node) => entry.nodeIds.includes(node.id));

/** The finished page, with only the parts that have something in them. */
export function EntryReading({ entry, nodes, onAdd, onOpenNode }: {
  entry: Entry;
  nodes: TreeNode[];
  onAdd(field: FieldKey): void;
  onOpenNode?(nodeId: string): void;
}) {
  const { data } = entry;
  const text = (key: TextKey) => data[key]?.trim() ?? "";
  const body = entry.body.trim();
  const linked = hasLinks(entry, nodes);
  const tags = entry.tags.length > 0 && <Detail name="Tags">{entry.tags.join(", ")}</Detail>;
  const chapters = linked && <Detail name="Linked chapters"><Links entry={entry} nodes={nodes} onOpen={onOpenNode} /></Detail>;

  if (entry.kind === "note") {
    const parts: { title: string; field: FieldKey; has: boolean }[] = [
      { title: "Text", field: "body", has: body !== "" },
      { title: "Category", field: "category", has: Boolean(data.category?.trim()) },
      { title: "Tags", field: "tags", has: entry.tags.length > 0 },
      { title: "Linked chapters", field: "nodeIds", has: linked },
    ];
    return (
      <>
        {body && <p className={prose}>{entry.body}</p>}
        <Details>
          {data.category?.trim() && <Detail name="Category">{data.category}</Detail>}
          {tags}
          {chapters}
          <Detail name="Last modified"><time dateTime={entry.updatedAt}>{entryTime(entry.updatedAt)}</time></Detail>
        </Details>
        <Missing words="Not added yet:" parts={parts.filter((part) => !part.has)} onAdd={onAdd} />
      </>
    );
  }

  const more = body !== "" || entry.tags.length > 0 || linked;
  const missing: { title: string; field: FieldKey }[] = SECTIONS.filter(({ fields }) => !fields.some(text)).map(
    ({ title, fields }) => ({ title, field: fields[0] }),
  );
  if (!more) missing.push({ title: "Additional details", field: "body" });
  return (
    <>
      {SECTIONS.map(({ title, fields }) => {
        const written = fields.filter(text);
        if (written.length === 0) return null;
        return (
          <Section key={title} title={title}>
            {ONE_LINE.includes(written[0]) ? (
              <Details>{written.map((key) => <Detail key={key} name={fieldLabel("character", key)}>{data[key]}</Detail>)}</Details>
            ) : (
              written.map((key) => (
                <div key={key} className="flex flex-col gap-1">
                  {fields.length > 1 && <h3 className={label}>{fieldLabel("character", key)}</h3>}
                  <p className={prose}>{data[key]}</p>
                </div>
              ))
            )}
          </Section>
        );
      })}
      {more && (
        <Section title="Additional details">
          {body && <p className={prose}>{entry.body}</p>}
          {(tags || chapters) && <Details>{tags}{chapters}</Details>}
        </Section>
      )}
      <Missing words="Not written yet:" parts={missing} onAdd={onAdd} />
    </>
  );
}

/** Only for browsers that cannot size a text box by its text in CSS. */
function grow(box: HTMLTextAreaElement | null) {
  if (!box || CSS.supports("field-sizing", "content")) return;
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + 2}px`;
}

export const parseTags = (text: string): string[] => [...new Set(text.split(",").map((tag) => tag.trim()).filter(Boolean))];

/** The same parts in the same order as the finished page, all of them, as fields. */
export function EntryForm({
  projectId, state, draft, nodes, tags, categories,
}: {
  projectId: string;
  state: DraftState;
  draft: EntryDraft;
  nodes: TreeNode[];
  /** in use in this book */
  tags: string[];
  categories: string[];
}) {
  const { entry, problems } = state;
  const categoryList = useId();
  const [tagText, setTagText] = useState(entry.tags.join(", "));
  // The text keeps a comma just typed. Once it means other tags than the entry has, the entry is right.
  const shownTags = parseTags(tagText).join("\n") === entry.tags.join("\n") ? tagText : entry.tags.join(", ");

  const setData = (patch: Partial<EntryData>) => draft.change("data", { ...draft.getState().entry.data, ...patch });
  const named = (key: FieldKey) => ({ label: fieldLabel(entry.kind, key), error: problems[key] });
  const box = (key: FieldKey, value: string, set: (value: string) => void) => ({
    id: fieldId(key),
    value,
    onChange: (event: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => set(event.target.value),
  });
  const name = (
    <Field {...named("title")}>
      <Input className="font-serif text-lg!" {...box("title", entry.title, (value) => draft.change("title", value))} />
    </Field>
  );
  const body = (
    <Field {...named("body")}>
      <Textarea
        ref={grow} onInput={(event) => grow(event.currentTarget)} rows={entry.kind === "note" ? 10 : 5} className="font-serif"
        {...box("body", entry.body, (value) => draft.change("body", value))}
      />
    </Field>
  );
  const details = (
    <>
      <div className="flex flex-col gap-2">
        <Field {...named("tags")} hint="Separate tags with commas.">
          <Input
            {...box("tags", shownTags, (value) => {
              setTagText(value);
              draft.change("tags", parseTags(value));
            })}
          />
        </Field>
        {tags.length > 0 && (
          <div role="group" aria-label="Tags in use" className="flex flex-wrap gap-x-3 gap-y-1">
            {tags.map((tag) => {
              const on = entry.tags.includes(tag);
              return (
                <button
                  key={tag} type="button" aria-pressed={on}
                  onClick={() => draft.change("tags", on ? entry.tags.filter((other) => other !== tag) : [...entry.tags, tag])}
                  className="min-w-0 max-w-full truncate text-sm text-ink-soft hover:text-ink aria-pressed:text-ink aria-pressed:underline touch:min-h-11 touch:min-w-11"
                >
                  {tag}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <EntryLinks
        id={fieldId("nodeIds")} nodes={nodes} nodeIds={entry.nodeIds} error={problems.nodeIds}
        onChange={(nodeIds) => draft.change("nodeIds", nodeIds)}
      />
    </>
  );

  if (entry.kind === "note") {
    return (
      <>
        {name}
        {body}
        <Field {...named("category")}>
          <Input list={categoryList} {...box("category", entry.data.category ?? "", (category) => setData({ category }))} />
        </Field>
        <datalist id={categoryList}>{categories.map((name) => <option key={name} value={name} />)}</datalist>
        {details}
        <p className="text-sm text-ink-soft">
          Last modified <time dateTime={entry.updatedAt}>{entryTime(entry.updatedAt)}</time>
        </p>
      </>
    );
  }
  return (
    <>
      <PortraitField projectId={projectId} entry={entry} problem={problems.portraitAssetId} onChange={(id) => setData({ portraitAssetId: id })} />
      {name}
      {SECTIONS.map(({ title, fields }) => {
        const inputs = fields.map((key) => {
          const props = box(key, entry.data[key] ?? "", (value) => setData({ [key]: value }));
          return (
            <Field key={key} {...named(key)}>
              {ONE_LINE.includes(key) ? (
                <Input {...props} />
              ) : (
                <Textarea ref={grow} onInput={(event) => grow(event.currentTarget)} rows={3} className="font-serif" {...props} />
              )}
            </Field>
          );
        });
        return fields.length === 1 ? <div key={title} className={asHeading}>{inputs}</div> : <Section key={title} title={title}>{inputs}</Section>;
      })}
      <Section title="Additional details">
        {body}
        {details}
      </Section>
    </>
  );
}

function PortraitField({ projectId, entry, problem, onChange }: {
  projectId: string;
  entry: Entry;
  problem?: string;
  onChange(assetId: string | null): void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLButtonElement>(null);
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const error = failed ?? problem;

  const upload = async (image: File) => {
    setFailed(null);
    setUploading(true);
    try {
      onChange((await api<Asset>(`/api/assets?projectId=${projectId}`, { method: "POST", body: image })).id);
    } catch (caught) {
      setFailed(errorMessage(caught));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex items-center gap-3">
      <Portrait entry={entry} className={cx("size-28 text-4xl", uploading && "opacity-50")} />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <Button ref={pick} variant="quiet" size="sm" busy={uploading} onClick={() => file.current?.click()}>
          {entry.data.portraitAssetId ? "Change portrait" : "Add portrait"}
        </Button>
        {entry.data.portraitAssetId && !uploading && (
          <Button
            variant="quiet" size="sm"
            onClick={() => {
              setFailed(null);
              onChange(null);
              // This button goes away with the portrait.
              pick.current?.focus();
            }}
          >
            Remove portrait
          </Button>
        )}
        <input
          ref={file} type="file" accept="image/*" className="hidden" aria-label="Portrait image"
          onChange={(event) => {
            const image = event.target.files?.[0];
            event.target.value = "";
            if (image) void upload(image);
          }}
        />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </div>
  );
}
