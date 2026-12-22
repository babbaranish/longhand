import type { LintKind } from "harper.js";
import type { FindingKind } from "./types";

interface Rule {
  kind: FindingKind;
  name: string;
  why: string;
  /** People in books talk how they talk, so these stay quiet between quotation marks. */
  quietInSpeech?: true;
}

const taste = null;

/** Harper's kinds in our words. A kind set to `taste` is about style, which is the writer's business, and is not shown. */
export const RULES: Record<LintKind, Rule | null> = {
  Spelling: { kind: "spelling", name: "Spelling", why: "This word is not in the dictionary. If it belongs in your book, add it." },
  Typo: { kind: "spelling", name: "Possible typo", why: "This looks like a slip of the keys. A reader may stumble on it." },
  Agreement: { kind: "grammar", name: "Agreement", why: "These words may not agree with each other.", quietInSpeech: true },
  BoundaryError: { kind: "grammar", name: "Joined or split words", why: "This may read better joined up, or split in two." },
  Capitalization: { kind: "grammar", name: "Capital letters", why: "A capital letter is usual here. Without one a reader may pause." },
  Eggcorn: { kind: "grammar", name: "Sound-alike phrases", why: "This phrase is usually written another way." },
  Formatting: { kind: "grammar", name: "Spacing", why: "The spacing here is unusual, and may show in print." },
  Grammar: { kind: "grammar", name: "Grammar", why: "This is an unusual construction. Keep it if the voice calls for it.", quietInSpeech: true },
  Malapropism: { kind: "grammar", name: "Sound-alike words", why: "A similar word may be the one you want." },
  Miscellaneous: { kind: "grammar", name: "Other suggestions", why: "This may be worth a second look." },
  Nonstandard: { kind: "grammar", name: "Informal wording", why: "This is informal. Keep it if the voice calls for it.", quietInSpeech: true },
  Punctuation: { kind: "grammar", name: "Punctuation", why: "The punctuation here may trip a reader." },
  Usage: { kind: "grammar", name: "Usual wording", why: "This is usually put another way.", quietInSpeech: true },
  WordChoice: { kind: "grammar", name: "Word choice", why: "Another word is usual here, and a reader may expect it." },
  WordOrder: { kind: "grammar", name: "Word order", why: "The words come in an unusual order here.", quietInSpeech: true },
  // Our own check knows about speech and deliberate echoes.
  Repetition: taste,
  Enhancement: taste,
  Readability: taste,
  Redundancy: taste,
  Regionalism: taste,
  Style: taste,
};

/** Single Harper rules that are noisy for fiction, or that our own checks do better. The reason comes first. */
export const TURNED_OFF = {
  "Our own checks cover these": ["RepeatedWords", "LongSentences"],
  "A speech over several paragraphs leaves its quotation marks open": ["UnclosedQuotes"],
  "Matters of house style": ["OxfordComma", "Dashes", "UseEllipsisCharacter", "EllipsisLength", "UseTitleCase", "DiscourseMarkers", "Towards"],
  "Voices and informal words": [
    "Gonna", "Gotta", "Wanna", "WillGonna", "KindOf", "YeaToYeah", "YehToYeah", "DoubleNegative", "HaveNegNoAny",
    "SubjectPronoun", "Regionalisms", "WeSeeUs", "MoreBetter",
  ],
  "Takes “They were good stairs” for a mistake": ["MissingPreposition"],
  "Says one vivid word should replace another": ["Freezing", "Starving", "Excellent", "VeryUnique", "FillerWords", "Hedging"],
  "Business and technical terms": ["ExpandTimeShorthands", "ExpandMemoryShorthands", "ExpandControl", "Really"],
};

/** Contractions and speech spellings Harper does not know. Dropped letters (nothin’, ol’) are handled by pattern. */
export const SPEECH_WORDS = new Set([
  "tis", "twas", "twere", "twill", "twould", "em", "til", "cause", "cos", "coz", "cuz", "course", "bout", "round",
  "neath", "fore", "ere", "spose", "s'pose", "nuff", "tain't", "'tain't", "lemme", "gimme", "dunno", "innit", "summat", "owt",
  "nowt", "c'mon", "y'all", "ma'am", "o'er", "e'er", "ne'er", "whatcha", "gotcha", "outta", "lotta", "kinda", "sorta",
]);

const OWN_NAMES: Record<string, string> = {
  RepeatedWord: "Repeated word",
  NearbyRepeat: "Word used again nearby",
  LongSentence: "Long sentence",
};

/** A name's possessive adds the name itself. */
export const dictionaryWord = ({ excerpt }: { excerpt: string }) => excerpt.replace(/['’]s$/i, "");

/** The readable name of a rule stored in Preferences.ignoredRules. */
export function ruleName(rule: string): string {
  return OWN_NAMES[rule] ?? RULES[rule as LintKind]?.name ?? rule;
}
