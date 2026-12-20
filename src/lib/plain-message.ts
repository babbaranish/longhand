import type { z } from "zod";

type Issue = z.ZodError["issues"][number];

/** A Zod issue in plain words that say what to do. Messages of our own, such as "needs a name", are kept. */
export function plainMessage(issue: Issue): string {
  const { message } = issue;
  if (message && !/^(Too (big|small)|Invalid|Unrecognized)/.test(message)) {
    return `${message[0].toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;
  }
  switch (issue.code) {
    case "too_big":
      if (issue.origin === "string") return `Use ${count(issue.maximum)} characters or fewer.`;
      return issue.origin === "array" ? `Use ${count(issue.maximum)} or fewer.` : `Use ${count(issue.maximum)} or less.`;
    case "too_small":
      if (issue.origin !== "string") return `Use ${count(issue.minimum)} or more.`;
      return issue.minimum === 1 ? "Needs at least one character." : `Needs at least ${count(issue.minimum)} characters.`;
    case "invalid_type":
      if (issue.expected === "number") return "Use a number.";
      return issue.expected === "int" ? "Use a whole number." : "Fill this in.";
    case "invalid_format":
      return issue.format === "date" ? "Choose a full date." : "Check this and try again.";
    case "invalid_value":
      return "Choose one from the list.";
    default:
      return "Check this and try again.";
  }
}

function count(value: number | bigint): string {
  return value.toLocaleString("en");
}

/** The first problem of each field, by its path in the schema ("title", "frontMatter.author"). Empty when all is right. */
export function plainProblems(schema: z.ZodType, values: unknown): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const issue of schema.safeParse(values).error?.issues ?? []) problems[issue.path.join(".")] ??= plainMessage(issue);
  return problems;
}
