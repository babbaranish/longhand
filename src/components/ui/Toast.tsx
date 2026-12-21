"use client";

import { X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "./Button";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import { subscribeModals, topModal } from "./modal-stack";
import { closeGone, trimToasts } from "./toast-queue";

type Tone = "info" | "error";
export type ToastOptions = {
  action?: { label: string; run: () => void };
  tone?: Tone;
  /** Runs once the toast is gone, after its action if that was chosen. */
  onClose?: () => void;
};
type ToastFn = (message: string, options?: ToastOptions) => void;
type ToastRecord = ToastOptions & { id: number; message: string; tone: Tone };

const DURATION = 6_000;
/** Time to read a message and take back what it is about. */
const ACTION_DURATION = 20_000;
/** Goes to the newest message that offers something, or else the newest, from wherever the writer is. */
const JUMP_KEY = "F8";
const ToastContext = createContext<ToastFn | null>(null);

const noopSubscribe = () => () => {};
const isMounted = () => true;
const notMounted = () => false;
const noHost = () => null;

const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
const isHidden = () => document.visibilityState === "hidden";

/** How much of the window's bottom is taken beside a book: a line such as "offline", the bar and the toolbar of a phone. */
function takenBelow(): number {
  const page = [...document.querySelectorAll("#page, #view")].find((element) => element.clientHeight);
  if (!page) return 0;
  const toolbar = [...page.querySelectorAll(".editor-toolbar")].find((element) => getComputedStyle(element).position === "fixed");
  const { bottom } = page.getBoundingClientRect();
  return Math.max(0, window.innerHeight - Math.min(bottom, toolbar?.getBoundingClientRect().top || bottom));
}

/**
 * Beside a book with room for its rails, messages keep to a corner, where they cover no line of the text: over the end of
 * the chapter list, or on the other side when that is closed.
 */
const SIDE = "items-center lg:[body:has(#chapters:not([hidden]))_&]:items-start lg:[body:has(#chapters[hidden])_&]:items-end";

// Top layer: shown as a popover, and shown again whenever it moves into a newly opened modal.
function showRegion(element: HTMLDivElement | null) {
  if (element && !element.matches(":popover-open")) element.showPopover();
}

// A new key per host element, so moving into a different modal remounts the region there.
const hostKeys = new WeakMap<Element, number>();
let hostSeq = 0;
function hostKey(host: Element | null): number {
  if (!host) return 0;
  let key = hostKeys.get(host);
  if (key === undefined) {
    hostSeq += 1;
    key = hostSeq;
    hostKeys.set(host, key);
  }
  return key;
}

export function useToast(): ToastFn {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("useToast must be used inside ToastProvider");
  return toast;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const hidden = useSyncExternalStore(onVisibility, isHidden, notMounted);
  /** goes up when someone moves on with Tab, who may be on the way to a message */
  const [steps, setSteps] = useState(0);
  const nextId = useRef(0);
  const regionRef = useRef<HTMLDivElement | null>(null);
  const toastsRef = useRef(toasts);
  const previousFocus = useRef<HTMLElement | null>(null);
  const pendingFocus = useRef<{ nextId: number | null } | null>(null);
  // Only a client render has a document to portal into, so the region waits for mount.
  const mounted = useSyncExternalStore(noopSubscribe, isMounted, notMounted);
  // The newest open modal is the host, so toasts stay tappable while it is open.
  const modal = useSyncExternalStore(subscribeModals, topModal, noHost);

  useEffect(() => {
    closeGone(toastsRef.current, toasts);
    toastsRef.current = toasts;
  }, [toasts]);

  // Remembers where focus was before a toast's button took it, so dismissing can return it there.
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && !regionRef.current?.contains(target)) previousFocus.current = target;
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  // Runs after the removed toast has left the DOM, so focus lands on a live element.
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const next =
      pending.nextId === null
        ? null
        : regionRef.current?.querySelector<HTMLElement>(`[data-toast-id="${pending.nextId}"] button`);
    const fallback = previousFocus.current?.isConnected ? previousFocus.current : null;
    (next ?? fallback)?.focus();
  }, [toasts]);

  const some = toasts.length > 0;
  useEffect(() => {
    if (!some) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") setSteps((n) => n + 1);
      if (event.key !== JUMP_KEY || event.defaultPrevented) return;
      event.preventDefault();
      // By age: on the page, errors stand below the others.
      const list = toastsRef.current;
      const newest = list.findLast(({ action }) => action) ?? list.at(-1);
      regionRef.current?.querySelector<HTMLElement>(`[data-toast-id="${newest?.id}"] button`)?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [some]);

  // The page gets shorter when something comes up below it, so its size says when to look again.
  useEffect(() => {
    if (!some) return;
    const place = () => regionRef.current?.style.setProperty("bottom", `${takenBelow()}px`);
    const watch = new ResizeObserver(place);
    document.querySelectorAll("#page, #view").forEach((page) => watch.observe(page));
    window.addEventListener("resize", place);
    place();
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [some, modal]);

  const dismiss = useCallback((id: number) => {
    // A message that goes takes its button along, and the browser does not say that the pointer or the focus left it.
    setHovered(false);
    setFocused(false);
    if (regionRef.current?.contains(document.activeElement)) {
      const list = toastsRef.current;
      const index = list.findIndex((item) => item.id === id);
      const neighbour = list[index + 1] ?? list[index - 1];
      pendingFocus.current = { nextId: neighbour?.id ?? null };
    }
    setToasts((list) => list.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback<ToastFn>((message, options = {}) => {
    nextId.current += 1;
    const record: ToastRecord = { ...options, id: nextId.current, message, tone: options.tone ?? "info" };
    setToasts((list) => trimToasts([...list, record]));
  }, []);

  const paused = hovered || focused || hidden;
  const info = toasts.filter((item) => item.tone === "info");
  const errors = toasts.filter((item) => item.tone === "error");

  const region = (
    <div
      key={hostKey(modal)}
      ref={(element) => {
        regionRef.current = element;
        showRegion(element);
      }}
      popover="manual"
      className="pointer-events-none inset-x-0 top-auto bottom-0 m-0 h-auto w-full overflow-visible border-0 bg-transparent p-0 text-ink"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <div className={cx("pointer-events-none flex flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))]", SIDE)}>
        <div aria-live="polite" className="flex w-full flex-col [align-items:inherit]">
          {info.map((item) => (
            <ToastItem key={item.id} toast={item} paused={paused} steps={steps} dismiss={dismiss} />
          ))}
        </div>
        <div role="alert" className="flex w-full flex-col [align-items:inherit]">
          {errors.map((item) => (
            <ToastItem key={item.id} toast={item} paused={paused} steps={steps} dismiss={dismiss} />
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <ToastContext value={toast}>
      {children}
      {mounted && createPortal(region, modal ?? document.body)}
    </ToastContext>
  );
}

/**
 * Errors stay until the writer closes them. Other messages leave by themselves, or they would lie over the page for good.
 * One with an action, such as Undo, must be in reach for whoever uses the keyboard or a screen reader, so it stays longer,
 * says which key goes to it, and starts over with every Tab. No clock runs while the pointer or the focus is on a message
 * or the tab is out of sight.
 */
function ToastItem({
  toast,
  paused,
  steps,
  dismiss,
}: {
  toast: ToastRecord;
  paused: boolean;
  steps: number;
  dismiss: (id: number) => void;
}) {
  const { id, tone, action } = toast;
  const timed = tone === "info";
  const duration = action ? ACTION_DURATION : DURATION;
  const remaining = useRef(duration);
  const started = useRef(0);

  useEffect(() => { remaining.current = duration; }, [duration, steps]);

  useEffect(() => {
    if (!timed || paused) return;
    started.current = Date.now();
    const timer = setTimeout(() => dismiss(id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - started.current;
    };
  }, [id, timed, paused, steps, dismiss]);

  return (
    <div
      data-toast-id={id}
      className="pointer-events-auto mt-2 flex max-w-[min(28rem,100%)] lg:[body:has(#chapters)_&]:max-w-80 items-center gap-2 rounded-md border border-line bg-raised py-2 pr-2 pl-4 shadow-float transition-[opacity,translate] duration-150 ease-out starting:translate-y-2 starting:opacity-0"
    >
      <p className={cx("min-w-0 flex-1 text-sm", tone === "error" ? "text-danger" : "text-ink")}>{toast.message}</p>
      {action && <span className="sr-only">{`Press ${JUMP_KEY} to go to this message.`}</span>}
      {action && (
        <Button
          variant="quiet"
          size="sm"
          onClick={() => {
            action.run();
            dismiss(id);
          }}
        >
          {action.label}
        </Button>
      )}
      <IconButton label="Dismiss" onClick={() => dismiss(id)}>
        <X aria-hidden="true" size={18} strokeWidth={1.75} />
      </IconButton>
    </div>
  );
}
