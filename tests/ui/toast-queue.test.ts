import { describe, expect, it, vi } from "vitest";
import { closeGone, trimToasts } from "@/components/ui/toast-queue";

type Item = { id: number; action?: { label: string }; onClose?: () => void };
const plain = (id: number): Item => ({ id });
const undo = (id: number): Item => ({ id, action: { label: "Undo" } });
const ids = (list: Item[]) => list.map((item) => item.id);

describe("trimToasts", () => {
  it("keeps everything up to three", () => {
    expect(ids(trimToasts([plain(1), undo(2), plain(3)]))).toEqual([1, 2, 3]);
  });

  it("drops the oldest plain toast first when a fourth arrives", () => {
    expect(ids(trimToasts([undo(1), plain(2), undo(3), plain(4)]))).toEqual([1, 3, 4]);
  });

  it("never drops an Undo toast while a plain one can go", () => {
    expect(ids(trimToasts([undo(1), undo(2), plain(3), undo(4)]))).toEqual([1, 2, 4]);
  });

  it("drops the oldest toast when every one has an action", () => {
    expect(ids(trimToasts([undo(1), undo(2), undo(3), undo(4)]))).toEqual([2, 3, 4]);
  });
});

describe("closeGone", () => {
  it("tells each toast that is no longer shown, once, however it went", () => {
    const closed = vi.fn();
    const toast = (id: number) => ({ ...undo(id), onClose: () => closed(id) });
    const all = [toast(1), toast(2), toast(3)];
    closeGone(all, all);
    expect(closed).not.toHaveBeenCalled();
    const trimmed = trimToasts([...all, toast(4)]);
    closeGone(all, trimmed);
    expect(closed.mock.calls).toEqual([[1]]);
    closeGone([plain(9)], []);
    closeGone(trimmed, [trimmed[1]]);
    expect(closed.mock.calls).toEqual([[1], [2], [4]]);
  });
});
