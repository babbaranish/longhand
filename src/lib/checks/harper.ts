import { Dialect, LocalLinter, SuggestionKind, type Lint, type LintKind } from "harper.js";
import { binary } from "harper.js/binary";
import { RULES, SPEECH_WORDS, TURNED_OFF } from "./rules";
import { dialogueRanges, isInside } from "./text";
import type { ParagraphFinding } from "./types";

// Only the worker (and the tests) may import this file: it brings in the 20 MB grammar engine.

const LANGUAGE = { language: "plaintext" } as const;
const APOSTROPHE = /['’]/;

async function createLinter(dialect: Dialect, isOn: (rule: string) => boolean): Promise<LocalLinter> {
  const linter = new LocalLinter({ binary, dialect });
  const config = await linter.getDefaultLintConfig();
  for (const rule of Object.keys(config)) config[rule] = Boolean(config[rule]) && isOn(rule);
  await linter.setLintConfig(config);
  return linter;
}

/** Loads the engine and returns a check for one paragraph. */
export async function createHarper(): Promise<(paragraph: string) => Promise<ParagraphFinding[]>> {
  // First on its own: the linters also start this without waiting, and a failure there would go unhandled.
  await binary.setup();
  const off = new Set(Object.values(TURNED_OFF).flat());
  const american = await createLinter(Dialect.American, (rule) => !off.has(rule));
  // A word is only worth a question when neither spelling tradition knows it. This one costs little next to the first.
  const british = await createLinter(Dialect.British, (rule) => rule === "SpellCheck");

  async function unknownWord(word: string): Promise<string[] | null> {
    const lints = await british.lint(word, LANGUAGE);
    const suggestions = lints.length ? lints.flatMap((lint) => replacements(lint)) : null;
    lints.forEach((lint) => lint.free());
    return suggestions;
  }

  return async (paragraph) => {
    const speech = dialogueRanges(paragraph);
    const findings: ParagraphFinding[] = [];
    for (const lint of await american.lint(paragraph, LANGUAGE)) {
      const kind = lint.lint_kind() as LintKind;
      const rule = RULES[kind];
      const span = lint.span();
      const start = span.start;
      const end = span.end;
      const excerpt = paragraph.slice(start, end);
      // A suggestion that would swallow a line break or a picture is not offered.
      let suggestions = /[\n\ufffc]/.test(excerpt) ? [] : replacements(lint);
      const detail = lint.message();
      span.free();
      lint.free();

      if (!rule || (rule.quietInSpeech && isInside(speech, start))) continue;
      if (rule.kind === "spelling" && isSpeechSpelling(excerpt, paragraph.slice(end, end + 2))) continue;
      if (kind === "Spelling") {
        const stem = excerpt.replace(/['’](?:ll|d|ve|re)$/i, "");
        const others = await unknownWord(excerpt);
        if (!others || (stem !== excerpt && !(await unknownWord(stem)))) continue;
        suggestions = [...new Set(suggestions.flatMap((word, i) => [word, others[i] ?? word]))];
      }
      findings.push({
        kind: rule.kind,
        rule: kind,
        start,
        end,
        excerpt,
        message: suggestions.length ? rule.why : `${rule.why} ${tidy(detail)}`,
        suggestions: suggestions.slice(0, 4),
      });
    }
    return findings;
  };
}

function replacements(lint: Lint): string[] {
  return lint.suggestions().map((suggestion) => {
    const kind = suggestion.kind();
    const text = suggestion.get_replacement_text();
    suggestion.free();
    if (kind === SuggestionKind.Remove) return "";
    return kind === SuggestionKind.InsertAfter ? lint.get_problem_text() + text : text;
  });
}

/** "nothin’", "an’", "ol’", "’tis": spelled the way it is said. */
function isSpeechSpelling(word: string, after: string): boolean {
  if (SPEECH_WORDS.has(word.toLowerCase().replaceAll("’", "'"))) return true;
  const dropped = APOSTROPHE.test(after.charAt(0)) && !/\p{L}/u.test(after.charAt(1));
  return dropped && (word.length <= 3 || /in$/i.test(word));
}

const tidy = (message: string) => message.replace(/`([^`]*)`/g, "“$1”").replace(/\s*\u2014\s*/g, ", ");
