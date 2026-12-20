import { splitSentences, syllables, wordsIn } from "./text";
import { remember } from "./cache";

export interface Readability {
  score: number;
  label: string;
  averageSentence: number;
}

interface Counts {
  words: number;
  sentences: number;
  syllables: number;
}

const counted = new Map<string, Counts>();

function count(paragraph: string): Counts {
  const words = wordsIn(paragraph);
  return {
    words: words.length,
    sentences: splitSentences(paragraph).filter(({ start, end }) => /[\p{L}\p{N}]/u.test(paragraph.slice(start, end))).length,
    syllables: words.reduce((sum, word) => sum + syllables(word.text), 0),
  };
}

const LABELS: [number, string][] = [
  [80, "Very easy to read"],
  [65, "Easy to read"],
  [50, "Fairly easy to read"],
  [30, "Demanding to read"],
  [0, "Very demanding to read"],
];

/** Flesch reading ease, kept between 0 and 100. */
export function readability(text: string): Readability {
  const total = { words: 0, sentences: 0, syllables: 0 };
  for (const paragraph of text.split(/\n{2,}/)) {
    const counts = remember(counted, paragraph, () => count(paragraph));
    total.words += counts.words;
    total.sentences += counts.sentences;
    total.syllables += counts.syllables;
  }
  if (total.words === 0) return { score: 0, label: "", averageSentence: 0 };
  const averageSentence = total.words / total.sentences;
  const ease = 206.835 - 1.015 * averageSentence - 84.6 * (total.syllables / total.words);
  const score = Math.round(Math.min(100, Math.max(0, ease)));
  return {
    score,
    label: LABELS.find(([least]) => score >= least)![1],
    averageSentence: Math.round(averageSentence * 10) / 10,
  };
}
