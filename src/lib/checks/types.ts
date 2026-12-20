export type FindingKind = "spelling" | "grammar" | "repetition" | "long_sentence";

export interface Finding {
  id: string;
  kind: FindingKind;
  /** Stored in Preferences.ignoredRules when the writer turns it off, so it never changes. Show it with ruleName(). */
  rule: string;
  start: number;
  end: number;
  /** The exact text between start and end. */
  excerpt: string;
  message: string;
  suggestions: string[];
}

/** A finding before it has an id, with positions counted from the start of its paragraph. */
export type ParagraphFinding = Omit<Finding, "id">;
