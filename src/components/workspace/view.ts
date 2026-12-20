// What the workspace shows, kept in the address so that Back, Forward and reloading work.
import { ENTRY_KINDS, type EntryKind } from "@/lib/types";

export type WorkspaceView =
  | { type: "text" }
  | { type: "outline" }
  | { type: "entry"; kind: EntryKind; id: string }
  | { type: "compare"; left: string; right: string };

export interface Address {
  /** The open chapter. It stays in the address behind the other views, so going back to the text finds it again. */
  nodeId: string | null;
  /** The open draft when it is not the chapter's primary one. */
  draftId: string | null;
  view: WorkspaceView;
}

export const TEXT: WorkspaceView = { type: "text" };

/** Ids go into request paths, so anything else in their place is left out. */
const idIn = (params: URLSearchParams, name: string) => {
  const value = params.get(name);
  return value && /^[\w-]{1,64}$/.test(value) ? value : null;
};

export function readAddress(search: string): Address {
  const params = new URLSearchParams(search);
  const nodeId = idIn(params, "node");
  return { nodeId, draftId: nodeId && idIn(params, "draft"), view: readView(params) };
}

function readView(params: URLSearchParams): WorkspaceView {
  const view = params.get("view");
  if (view === "outline") return { type: "outline" };
  const kind = ENTRY_KINDS.find((known) => known === view);
  const id = idIn(params, "entry");
  if (kind && id) return { type: "entry", kind, id };
  const left = idIn(params, "left");
  const right = idIn(params, "right");
  return view === "compare" && left && right ? { type: "compare", left, right } : TEXT;
}

export function writeAddress({ nodeId, draftId, view }: Address): string {
  const params = new URLSearchParams();
  if (nodeId) params.set("node", nodeId);
  if (nodeId && draftId) params.set("draft", draftId);
  if (view.type === "entry") {
    params.set("view", view.kind);
    params.set("entry", view.id);
  } else if (view.type !== "text") params.set("view", view.type);
  if (view.type === "compare") {
    params.set("left", view.left);
    params.set("right", view.right);
  }
  const search = params.toString();
  return search && `?${search}`;
}

type Page = Pick<Window, "location" | "history" | "addEventListener" | "removeEventListener">;

/**
 * The part of the address after the "?", for useSyncExternalStore. Next keeps its router in step with pushState without
 * asking the server, but tells its own hooks only a moment later, which would show the old chapter meanwhile.
 */
export function createAddressBar(path: string, search: string, page: Page = window) {
  let known = search;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      page.addEventListener("popstate", listener);
      return () => {
        listeners.delete(listener);
        page.removeEventListener("popstate", listener);
      };
    },
    /** While another page is taking over, or this one is not in the address yet, what was shown stays. */
    get: () => (page.location.pathname === path ? (known = page.location.search) : known),
    go(address: Address, replace = false) {
      const next = writeAddress(address);
      if (page.location.pathname !== path || page.location.search === next) return;
      page.history[replace ? "replaceState" : "pushState"](null, "", path + next);
      listeners.forEach((listener) => listener());
    },
  };
}
