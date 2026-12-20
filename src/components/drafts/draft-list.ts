import { api as request, ApiError } from "@/lib/api";
import type { Draft, TreeNode } from "@/lib/types";

export interface DraftsState {
  /** Primary first, then the oldest. null until they arrive. */
  drafts: Draft[] | null;
  /** Newest deletion first. null until something asks for them, see `refreshDeleted`. */
  deleted: Draft[] | null;
  failed: boolean;
  /** The server says that the chapter itself is deleted. */
  gone: boolean;
}
/** What the rest of the workspace needs to know after a change. */
export interface DraftResult {
  node: TreeNode;
  projectWordCount: number;
}
type Saved = DraftResult & { draft: Draft };
type Edit = (drafts: Draft[]) => Draft[];

export const NOTHING: DraftsState = { drafts: null, deleted: null, failed: false, gone: false };
const NEW = "new ";
/** On screen already, but not on the server yet, so it can't be opened. */
export const isComing = ({ id }: Draft) => id.startsWith(NEW);

const arrange = (drafts: Draft[]) =>
  [...drafts].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.localeCompare(b.createdAt));
const without = (drafts: Draft[], id: string) => drafts.filter((draft) => draft.id !== id);
const withPrimary = (drafts: Draft[], id: string) => drafts.map((draft) => ({ ...draft, isPrimary: draft.id === id }));

/**
 * A chapter's drafts, shared by everything that shows them. Changes appear at once and go to the server one after the
 * other. One that fails is taken back, and those made after it stay.
 */
export class DraftList {
  private state = NOTHING;
  private confirmed: Draft[] | null = null;
  private deleted: Draft[] | null = null;
  private gone = false;
  private pending: Edit[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly nodeId: string,
    private readonly api: typeof request = request,
  ) {}

  readonly get = () => this.state;

  readonly subscribe = (onChange: () => void) => {
    this.listeners.add(onChange);
    if (this.listeners.size === 1) void this.refresh();
    return () => void this.listeners.delete(onChange);
  };

  async refresh(): Promise<void> {
    await this.send(null, () => this.api<Draft[]>(`/api/nodes/${this.nodeId}/drafts`), (before, drafts) => {
      this.gone = false;
      // One that is missing now was deleted in another window. In neither list, its open text would leave the page.
      const missing = before.filter(({ id }) => !drafts.some((draft) => draft.id === id));
      if (this.deleted) this.deleted = [...missing, ...this.deleted.filter(({ id }) => !missing.some((draft) => draft.id === id))];
      return drafts;
    }).catch((error: unknown) => {
      this.gone = error instanceof ApiError && error.code === "not_found";
      if (this.confirmed) this.draw();
      else this.show({ ...NOTHING, failed: true, gone: this.gone });
    });
  }

  /** Rejects when they can't be read. */
  async refreshDeleted(): Promise<void> {
    const answer = this.queue.then(() => this.api<Draft[]>(`/api/nodes/${this.nodeId}/drafts?deleted=1`));
    this.queue = answer.catch(() => {});
    this.deleted = await answer;
    this.draw();
  }

  /** `before` brings the server up to date with the draft that is copied. */
  create(name: string, copyOf?: Draft, before?: () => Promise<void>): Promise<Draft> {
    const now = new Date().toISOString();
    const coming: Draft = {
      id: NEW + crypto.randomUUID(), nodeId: this.nodeId, name, isPrimary: false, wordCount: copyOf?.wordCount ?? 0, createdAt: now, updatedAt: now,
    };
    return this.send(
      (drafts) => [...drafts, coming],
      async () => {
        await before?.();
        return this.api<Draft>(`/api/nodes/${this.nodeId}/drafts`, { body: { name, copyOf: copyOf?.id } });
      },
      (drafts, draft) => [...drafts, draft],
    );
  }

  rename(id: string, name: string): Promise<DraftResult> {
    return this.update(id, { name }, (drafts) => drafts.map((draft) => (draft.id === id ? { ...draft, name } : draft)));
  }

  makePrimary(id: string): Promise<DraftResult> {
    return this.update(id, { isPrimary: true }, (drafts) => withPrimary(drafts, id));
  }

  /** `before` sends what was written in it last, so that bringing it back on another device has everything. */
  remove(id: string, before?: () => Promise<void>): Promise<DraftResult> {
    return this.update(id, { deleted: true }, (drafts) => without(drafts, id), before);
  }

  putBack(draft: Draft): Promise<DraftResult> {
    return this.update(draft.id, { deleted: false }, (drafts) => [...without(drafts, draft.id), draft]);
  }

  private update(id: string, body: { name?: string; isPrimary?: true; deleted?: boolean }, edit: Edit, before?: () => Promise<void>) {
    return this.send(
      edit,
      async () => {
        await before?.();
        return this.api<Saved>(`/api/documents/${id}`, { method: "PATCH", body });
      },
      (drafts, { draft }) => {
        if (body.deleted !== undefined && this.deleted) {
          const others = without(this.deleted, id);
          this.deleted = body.deleted ? [draft, ...others] : others;
        }
        return edit(drafts).map((one) => (one.id === id ? draft : one));
      },
    );
  }

  private async send<T>(edit: Edit | null, call: () => Promise<T>, settle: (drafts: Draft[], result: T) => Draft[]): Promise<T> {
    if (edit) this.pending.push(edit);
    this.draw();
    const answer = this.queue.then(call);
    this.queue = answer.catch(() => {});
    try {
      const result = await answer;
      this.confirmed = settle(this.confirmed ?? [], result);
      return result;
    } finally {
      this.pending = this.pending.filter((one) => one !== edit);
      this.draw();
    }
  }

  private draw() {
    if (!this.confirmed) return;
    const drafts = arrange(this.pending.reduce((all, edit) => edit(all), this.confirmed));
    const deleted = this.deleted?.filter(({ id }) => !drafts.some((draft) => draft.id === id)) ?? null;
    this.show({ drafts, deleted, failed: false, gone: this.gone });
  }

  private show(state: DraftsState) {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
}

/** "Draft 2" for a second one, or the next number that is free. */
export function nextName(drafts: Draft[]): string {
  const taken = new Set(drafts.map(({ name }) => name));
  let number = drafts.length + 1;
  while (taken.has(`Draft ${number}`)) number++;
  return `Draft ${number}`;
}

export const MAX_NAME = 200;
export const copyName = (name: string) => `${name.slice(0, MAX_NAME - " copy".length)} copy`;

/** The primary draft is the one others are held against, so it goes on the left. */
export const sidesOf = (one: Draft, other: Draft): [left: string, right: string] =>
  other.isPrimary ? [other.id, one.id] : [one.id, other.id];
