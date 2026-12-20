/** Accepts the bare code or a whole SETUP_CODE=... line pasted from the run guide, and drops any spaces. */
export function setupCodeFrom(pasted: string): string {
  return pasted.replace(/^\s*SETUP_CODE=/, "").replace(/\s+/g, "");
}
