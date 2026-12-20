import { describe, expect, it } from "vitest";
import { trimToasts } from "@/components/ui/toast-queue";

type Item = { id: number; action?: { label: string } };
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
