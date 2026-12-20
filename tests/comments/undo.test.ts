import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closeGone } from "@/components/ui/toast-queue";
import { putComment, readComments, removeComment } from "@/lib/comments/comments";
import { Sessions } from "@/lib/manuscript/session";
import { FakeProfile } from "../client/fake-browser";
import { FakeServer, type } from "../client/fake-server";

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const ID = "00000000-0000-4000-8000-000000000001";
const COMMENT = { id: ID, text: "Which one?", quote: "ferry", createdAt: "2026-12-01T10:00:00.000Z", resolvedAt: null };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("brings a deleted comment back long after another chapter was opened, then lets the document go", async () => {
  const server = new FakeServer();
  type(server.doc, "The ferry");
  const sessions = new Sessions(new FakeProfile(server).window());
  const leave = sessions.open("n1", () => {});
  await wait(0);
  const doc = sessions.view("n1").doc!;
  putComment(doc, COMMENT);
  removeComment(doc, ID);

  const toast = { action: {}, onClose: sessions.open("n1", () => {}) };
  leave();
  await wait(10 * 60_000);
  expect(doc.isDestroyed).toBe(false);

  putComment(doc, COMMENT);
  closeGone([toast], []);
  await wait(60_000);
  expect(doc.isDestroyed).toBe(true);
  expect(readComments(server.doc).get(ID)?.text).toBe("Which one?");
});
