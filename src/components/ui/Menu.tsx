"use client";

import { Check, type LucideIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { cx } from "./cx";
import { placeMenu } from "./position";

export type MenuItem = {
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** The choice that applies now, in a menu of choices. */
  current?: boolean;
};

const itemSelector = '[role="menuitem"]:not(:disabled)';

// A manual popover sits in the top layer, so no ancestor can clip it. Outside clicks and Escape close it here.
export function Menu({ label, trigger, items }: { label: string; trigger: ReactNode; items: MenuItem[] }) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        menuRef.current?.hidePopover();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Only the menu closes, so a drawer around it stays open.
      event.preventDefault();
      returnFocus.current = true;
      menuRef.current?.hidePopover();
    };
    document.addEventListener("pointerdown", onPointerDown);
    // First in line, so the drawer sees that this key is already used.
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  function firstItem(): HTMLElement | null {
    return menuRef.current?.querySelector<HTMLElement>(itemSelector) ?? null;
  }

  function show() {
    const menu = menuRef.current;
    const button = triggerRef.current;
    if (!menu || !button || menu.matches(":popover-open")) return;
    menu.showPopover();
    // The toggle event comes a moment later, and Escape has to work at once.
    setOpen(true);
    const rect = button.getBoundingClientRect();
    const { top, left } = placeMenu(
      { top: rect.top, bottom: rect.bottom, left: rect.left },
      { width: menu.offsetWidth, height: menu.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
  }

  function onMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const menu = menuRef.current;
    if (!menu) return;
    const enabled = Array.from(menu.querySelectorAll<HTMLElement>(itemSelector));
    if (enabled.length === 0) return;
    const current = enabled.indexOf(document.activeElement as HTMLElement);
    const last = enabled.length - 1;

    if (event.key === "Tab") {
      event.preventDefault();
      returnFocus.current = true;
      menu.hidePopover();
      return;
    }
    if (event.key === "ArrowDown") enabled[(current + 1) % enabled.length].focus();
    else if (event.key === "ArrowUp") enabled[current <= 0 ? last : current - 1].focus();
    else if (event.key === "Home") enabled[0].focus();
    else if (event.key === "End") enabled[last].focus();
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const letter = event.key.toLowerCase();
      const order = [...enabled.slice(current + 1), ...enabled.slice(0, current + 1)];
      order.find((item) => item.textContent?.trim().toLowerCase().startsWith(letter))?.focus();
    } else return;
    event.preventDefault();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center justify-center rounded-sm text-ink transition-[background-color] duration-150 ease-out hover:bg-ink/8 active:bg-ink/12 touch:min-h-11 touch:min-w-11"
        onClick={(event) => {
          const menu = menuRef.current;
          if (!menu) return;
          if (menu.matches(":popover-open")) {
            menu.hidePopover();
            return;
          }
          show();
          // detail is 0 for keyboard and screen reader activation, so focus moves into the list only then.
          if (event.detail === 0) firstItem()?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown") return;
          event.preventDefault();
          show();
          firstItem()?.focus();
        }}
      >
        {trigger}
      </button>
      <div
        ref={menuRef}
        popover="manual"
        role="menu"
        aria-label={label}
        onToggle={(event) => {
          const isOpen = event.newState === "open";
          setOpen(isOpen);
          if (isOpen || !returnFocus.current) return;
          returnFocus.current = false;
          // Only move focus back when nothing else took it, such as a dialog the item opened.
          const active = document.activeElement;
          if (!active || active === document.body || menuRef.current?.contains(active)) {
            triggerRef.current?.focus();
          }
        }}
        onKeyDown={onMenuKeyDown}
        className="inset-auto m-0 max-h-[calc(100dvh-1rem)] min-w-44 overflow-y-auto rounded-md border border-line bg-raised p-1 text-ink shadow-float transition-[opacity] duration-150 ease-out starting:opacity-0"
      >
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              aria-current={item.current || undefined}
              onClick={() => {
                returnFocus.current = true;
                menuRef.current?.hidePopover();
                // Focus the trigger first, so a sheet the item opens returns focus here when it closes.
                triggerRef.current?.focus();
                item.onSelect();
              }}
              className={cx(
                "flex min-h-9 w-full items-center gap-2.5 rounded-sm px-2.5 text-left text-sm transition-[background-color] duration-150 ease-out hover:bg-ink/8 focus-visible:bg-ink/8 disabled:cursor-not-allowed disabled:opacity-50 touch:min-h-11",
                item.danger ? "text-danger" : "text-ink",
              )}
            >
              {Icon && <Icon aria-hidden="true" size={18} strokeWidth={1.75} className="shrink-0" />}
              {item.label}
              {item.current && <Check aria-hidden="true" size={18} strokeWidth={1.75} className="ml-auto shrink-0" />}
            </button>
          );
        })}
      </div>
    </>
  );
}
