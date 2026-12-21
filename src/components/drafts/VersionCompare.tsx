"use client";

import "@/lib/compare/compare.css";
import { Schema } from "@tiptap/pm/model";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, IconButton } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { type Change, compareDocs, type Comparison, inSlices } from "@/lib/compare/diff";
import type { SideName } from "@/lib/compare/extension";
import { plainText } from "@/lib/manuscript/plain-text";
import { useDocument } from "@/lib/manuscript/use-document";
import { icon, Legend } from "./parts";

/** Comparing for longer than this, it settles for whole paragraphs. */
const LIMIT = 1_500;

const SPOKEN: Record<Change["kind"], string> = {
  changed: "a changed paragraph",
  removed: "only in the version",
  added: "only in the text now",
  replaced: "different text on each side",
};

// The server sends a version as words only, so the text of now is compared as words too.
const schema = new Schema({ nodes: { doc: { content: "paragraph*" }, paragraph: { content: "text*" }, text: {} } });
export const wordsOnly = (text: string) =>
  schema.node("doc", null, text.split("\n\n").filter(Boolean).map((words) => schema.node("paragraph", null, schema.text(words))));

/** An old version beside the text as it is now, only to read. Each paragraph stands next to its other version, on a phone below it. */
export function VersionCompare({ documentId, name, text, onClose }: {
  documentId: string;
  name: string;
  /** the version's words */
  text: string;
  onClose(): void;
}) {
  const { doc, error } = useDocument(documentId);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const rows = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!doc) return;
    let stop = () => {};
    const compare = () => {
      stop();
      const end = performance.now() + LIMIT;
      stop = inSlices(compareDocs(wordsOnly(text), wordsOnly(plainText(doc)), () => performance.now() > end), (found) => {
        setComparison(found);
        setCurrent(null);
      });
    };
    compare();
    // Another window may still be writing in it.
    doc.on("update", compare);
    return () => {
      stop();
      doc.off("update", compare);
    };
  }, [doc, text]);

  const changes = comparison?.changes ?? [];
  const change = current === null ? null : changes[current];
  function goTo(index: number) {
    const next = (index + changes.length) % changes.length;
    setCurrent(next);
    const { left, right } = changes[next];
    rows.current?.querySelector(left === null ? `[data-right="${right}"]` : `[data-left="${left}"]`)?.scrollIntoView({ block: "center" });
  }

  const side = (name: SideName, index: number | null, marked: { from: number; to: number }[] | null, both: boolean) => {
    if (index === null) return <span aria-hidden="true" className="max-md:hidden" />;
    const words = comparison![name][index].node.textContent;
    return (
      <p
        {...{ [`data-${name}`]: index }}
        // What did not change is there twice for the eye only.
        aria-hidden={(both && !marked && name === "left") || undefined}
        className={cx(
          "min-w-0 border-l-2 pl-3 whitespace-pre-wrap wrap-anywhere",
          marked || !both ? "border-line-strong" : "border-transparent",
          both && !marked && name === "left" && "max-md:hidden",
          change?.[name] === index && "rounded-sm outline-2 outline-offset-4 outline-line-strong",
        )}
      >
        <Marked words={words} ranges={both ? marked ?? [] : [{ from: 0, to: words.length }]} side={name} />
      </p>
    );
  };

  return (
    <Dialog
      open wide onClose={onClose} title={`${name}, compared with now`}
      footer={
        <>
          <div role="group" aria-label="Changes" className="mr-auto flex items-center gap-0.5">
            <IconButton label="Previous change" disabled={!changes.length} onClick={() => goTo((current ?? 0) - 1)}><ArrowUp {...icon} /></IconButton>
            <IconButton label="Next change" disabled={!changes.length} onClick={() => goTo(current === null ? 0 : current + 1)}><ArrowDown {...icon} /></IconButton>
            <p className="px-1.5 text-sm text-ink-soft tabular-nums">
              {!!changes.length && `${change ? `${current! + 1} of ` : ""}${changes.length.toLocaleString()} ${changes.length === 1 ? "change" : "changes"}`}
            </p>
          </div>
          <Button variant="quiet" onClick={onClose}>Close</Button>
        </>
      }
    >
      <p role="status" className="sr-only">{change && `Change ${current! + 1} of ${changes.length}, ${SPOKEN[change.kind]}`}</p>
      {!comparison ? (
        <p role="status" className="text-sm text-ink-soft">{(!doc && error) || "Comparing"}</p>
      ) : !changes.length ? (
        <p className="text-sm text-ink-soft">The words are the same now.</p>
      ) : (
        <>
          <Legend left="the version" right="the text now" />
          <p className="text-xs text-ink-soft">Only the words are compared, not how they look.</p>
          <div ref={rows} className="grid gap-x-8 gap-y-4 font-serif text-base leading-7 md:grid-cols-2">
            <p className="pl-3.5 font-sans text-sm font-semibold max-md:hidden">{name}</p>
            <p className="pl-3.5 font-sans text-sm font-semibold max-md:hidden">Now</p>
            {comparison.rows.map(({ left, right, words }) => {
              const both = left !== null && right !== null;
              return (
                <div key={`${left} ${right}`} className="contents">
                  {side("left", left, words?.left ?? null, both)}
                  {side("right", right, words?.right ?? null, both)}
                </div>
              );
            })}
          </div>
        </>
      )}
    </Dialog>
  );
}

function Marked({ words, ranges, side }: { words: string; ranges: { from: number; to: number }[]; side: SideName }) {
  return (
    <>
      {ranges.map(({ from, to }, i) => (
        <span key={from}>
          {words.slice(ranges[i - 1]?.to ?? 0, from)}
          <span role={side === "left" ? "deletion" : "insertion"} className={cx("compare-words", side === "left" ? "compare-removed" : "compare-added")}>
            {words.slice(from, to)}
          </span>
        </span>
      ))}
      {words.slice(ranges.at(-1)?.to ?? 0)}
    </>
  );
}
