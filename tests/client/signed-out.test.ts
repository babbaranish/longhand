import { afterEach, describe, expect, it } from "vitest";
import { announceSignOut, onSignOutElsewhere } from "@/components/settings/signed-out";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
});

describe("sign-out broadcast", () => {
  it("tells the other windows of this browser that the session ended", async () => {
    let heard = 0;
    stop = onSignOutElsewhere(() => heard++);
    announceSignOut();
    await wait(50);
    expect(heard).toBe(1);
  });

  it("stops telling a window once it has stopped listening", async () => {
    let heard = 0;
    const unsubscribe = onSignOutElsewhere(() => heard++);
    unsubscribe();
    announceSignOut();
    await wait(50);
    expect(heard).toBe(0);
  });
});
