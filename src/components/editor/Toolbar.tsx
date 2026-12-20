"use client";

import { useEditorState, type Editor as TiptapEditor } from "@tiptap/react";
import {
  Asterisk, Bold, ChevronDown, ImagePlus, Italic, Link, List, ListOrdered, type LucideIcon, MessageSquarePlus, Redo2, Strikethrough,
  TextAlignCenter, TextAlignEnd, TextAlignJustify, TextAlignStart, TextQuote, Underline, Undo2,
} from "lucide-react";
import { type CSSProperties, Fragment, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { IconButton, Menu, useToast } from "@/components/ui";
import { canComment, startComment } from "@/lib/comments/extension";
import { addImages } from "@/lib/editor/images";
import type { ToolbarItem } from "@/lib/types";
import { LinkForm } from "./LinkForm";
import "./editor.css";

const BLOCKS = ["Paragraph", "Heading", "Subheading", "Small heading"] as const;
const ALIGNMENTS = [
  { value: "left", label: "Align left", icon: TextAlignStart },
  { value: "center", label: "Centre", icon: TextAlignCenter },
  { value: "right", label: "Align right", icon: TextAlignEnd },
  { value: "justify", label: "Justify", icon: TextAlignJustify },
] as const;

type ButtonItem = Exclude<ToolbarItem, "block" | "align" | "link" | "image">;
const BUTTONS: Record<ButtonItem, { label: string; icon: LucideIcon; run(editor: TiptapEditor): void }> = {
  // Undo and redo are pressed in a row, so they leave the focus where it is.
  undo: { label: "Undo", icon: Undo2, run: (editor) => editor.commands.undo() },
  redo: { label: "Redo", icon: Redo2, run: (editor) => editor.commands.redo() },
  bold: { label: "Bold", icon: Bold, run: (editor) => editor.chain().focus().toggleBold().run() },
  italic: { label: "Italic", icon: Italic, run: (editor) => editor.chain().focus().toggleItalic().run() },
  underline: { label: "Underline", icon: Underline, run: (editor) => editor.chain().focus().toggleUnderline().run() },
  strike: { label: "Strikethrough", icon: Strikethrough, run: (editor) => editor.chain().focus().toggleStrike().run() },
  bulletList: { label: "Bulleted list", icon: List, run: (editor) => editor.chain().focus().toggleBulletList().run() },
  orderedList: { label: "Numbered list", icon: ListOrdered, run: (editor) => editor.chain().focus().toggleOrderedList().run() },
  blockquote: { label: "Quote", icon: TextQuote, run: (editor) => editor.chain().focus().toggleBlockquote().run() },
  sceneBreak: { label: "Scene break", icon: Asterisk, run: (editor) => editor.chain().focus().insertSceneBreak().run() },
  comment: { label: "Comment", icon: MessageSquarePlus, run: (editor) => void startComment(editor) },
};

const GROUPS: ToolbarItem[][] = [
  ["undo", "redo"],
  ["block"],
  ["bold", "italic", "underline", "strike"],
  ["align"],
  ["bulletList", "orderedList", "blockquote"],
];
const groupOf = (item: ToolbarItem) => GROUPS.findIndex((group) => group.includes(item));
/** The writer's own order, cut where one group ends and the next begins. */
export const groups = (items: ToolbarItem[]): ToolbarItem[][] =>
  items.reduce<ToolbarItem[][]>((all, item) => {
    const last = all.at(-1);
    if (last && groupOf(last[0]) === groupOf(item)) last.push(item);
    else all.push([item]);
    return all;
  }, []);

const icon = { "aria-hidden": true, size: 18, strokeWidth: 1.75 } as const;

function readState(editor: TiptapEditor | null) {
  if (!editor) return null;
  const heading = [1, 2, 3].find((level) => editor.isActive("heading", { level })) ?? 0;
  return {
    // Not editor.isEditable: it is false until the text is on the page, and nothing tells the toolbar when that happens.
    enabled: editor.options.editable,
    undo: editor.can().undo(),
    redo: editor.can().redo(),
    heading,
    align: ALIGNMENTS.findIndex(({ value }) => editor.isActive({ textAlign: value })),
    link: editor.isActive("link"),
    comment: canComment(editor.state),
    active: {
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
      strike: editor.isActive("strike"),
      bulletList: editor.isActive("bulletList"),
      orderedList: editor.isActive("orderedList"),
      blockquote: editor.isActive("blockquote"),
    } as Partial<Record<ToolbarItem, boolean>>,
  };
}

export function Toolbar({ editor, items, projectId }: { editor: TiptapEditor | null; items: ToolbarItem[]; projectId: string }) {
  const toast = useToast();
  const bar = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const current = useRef(0);
  const [linking, setLinking] = useState(false);
  // Reads the prop: the hook's own snapshot has no editor until the first change after the editor arrives.
  const state = useEditorState({ editor, selector: () => readState(editor) });
  const enabled = state?.enabled ?? false;

  // One Tab stop for the whole row. Done on the elements, because Menu draws its own button.
  const buttons = () => Array.from(row.current?.querySelectorAll<HTMLButtonElement>("button:not([role=menuitem])") ?? []);
  function moveStop() {
    const all = buttons();
    current.current = Math.max(0, Math.min(current.current, all.length - 1));
    all.forEach((button, i) => (button.tabIndex = i === current.current ? 0 : -1));
  }
  useLayoutEffect(moveStop);

  function onKeyDown(event: KeyboardEvent) {
    const all = buttons();
    const at = all.indexOf(event.target as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    all[(to + all.length) % all.length].focus();
  }

  // On a phone the row is fixed to the bottom, which the on-screen keyboard covers.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const follow = () => {
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      bar.current?.style.setProperty("--keyboard", `${Math.round(covered)}px`);
    };
    follow();
    viewport.addEventListener("resize", follow);
    viewport.addEventListener("scroll", follow);
    return () => {
      viewport.removeEventListener("resize", follow);
      viewport.removeEventListener("scroll", follow);
    };
  }, []);

  function control(item: ToolbarItem) {
    if (item === "block") {
      const name = BLOCKS[state?.heading ?? 0];
      return (
        <Menu
          label={`${name}, text style`}
          trigger={
            <span className="flex h-9 w-34 items-center justify-between gap-2 px-2.5 text-sm touch:h-11">
              {name}
              <ChevronDown {...icon} size={16} className="text-ink-soft" />
            </span>
          }
          items={BLOCKS.map((label, level) => ({
            label,
            current: level === (state?.heading ?? 0),
            disabled: !enabled,
            onSelect: () => {
              const chain = editor?.chain().focus();
              if (level === 0) chain?.setParagraph().run();
              else chain?.setHeading({ level: level as 1 | 2 | 3 }).run();
            },
          }))}
        />
      );
    }
    if (item === "align") {
      const now = ALIGNMENTS[Math.max(0, state?.align ?? 0)];
      return (
        <Menu
          label={`${now.label}, alignment`}
          trigger={
            <span className="flex h-9 items-center gap-1 px-2 touch:h-11 touch:px-3">
              <now.icon {...icon} />
              <ChevronDown {...icon} size={16} className="text-ink-soft" />
            </span>
          }
          items={ALIGNMENTS.map(({ value, label, icon: Icon }) => ({
            label,
            icon: Icon,
            current: value === now.value,
            disabled: !enabled,
            onSelect: () => {
              const chain = editor?.chain().focus();
              // Left is how text stands by default, so it is stored as nothing.
              if (value === "left") chain?.unsetTextAlign().run();
              else chain?.setTextAlign(value).run();
            },
          }))}
        />
      );
    }
    if (item === "link") {
      return (
        <IconButton
          label="Link"
          active={state?.link ?? false}
          aria-haspopup="dialog"
          aria-expanded={linking}
          disabled={!enabled}
          style={{ anchorName: "--toolbar-link" } as CSSProperties}
          onClick={() => setLinking(!linking)}
        >
          <Link {...icon} />
        </IconButton>
      );
    }
    if (item === "image") {
      return (
        <IconButton label="Add image" disabled={!enabled} onClick={() => file.current?.click()}>
          <ImagePlus {...icon} />
        </IconButton>
      );
    }
    const { label, icon: Icon, run } = BUTTONS[item];
    // Still focusable when there is nothing to undo or to comment on, or the keyboard would lose its place in the row.
    const spent = (item === "undo" && !state?.undo) || (item === "redo" && !state?.redo) || (item === "comment" && !state?.comment);
    return (
      <IconButton
        label={item === "comment" && spent ? "Comment (select some words first)" : label}
        active={state?.active[item]}
        disabled={!enabled}
        aria-disabled={spent || undefined}
        className={spent && enabled ? "opacity-50" : undefined}
        onClick={() => editor && !spent && run(editor)}
      >
        <Icon {...icon} />
      </IconButton>
    );
  }

  if (items.length === 0) return null;
  return (
    <div ref={bar} className="editor-toolbar">
      <div
        ref={row}
        role="toolbar"
        aria-label="Formatting"
        className="editor-toolbar-row"
        // Pressing a button must not take the selection, or a phone's keyboard, away from the text.
        onMouseDown={(event) => event.preventDefault()}
        onKeyDown={onKeyDown}
        onFocus={(event) => {
          const at = buttons().findIndex((button) => button.contains(event.target));
          if (at < 0) return;
          current.current = at;
          moveStop();
        }}
      >
        {/* Where the row is too long, a whole group goes to the next line, never one button alone. */}
        {groups(items).map((group) => (
          <span key={group[0]} className="flex items-center">
            {group.map((item) => <Fragment key={item}>{control(item)}</Fragment>)}
          </span>
        ))}
      </div>
      {linking && editor && enabled && <LinkForm editor={editor} onClose={() => setLinking(false)} />}
      <input
        ref={file}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (editor) void addImages(editor, files, { projectId, onError: (message) => toast(message, { tone: "error" }) });
        }}
      />
    </div>
  );
}
