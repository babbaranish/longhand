const CHANNEL = "longhand:signed-out";

/** Tells the other windows of this browser that the session ended, so they leave the manuscript. */
export function announceSignOut(): void {
  if (typeof BroadcastChannel === "undefined") return;
  new BroadcastChannel(CHANNEL).postMessage("signed-out");
}

/** Calls the listener when another window signs out. Returns the function that stops listening. */
export function onSignOutElsewhere(listener: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => listener();
  return () => channel.close();
}
