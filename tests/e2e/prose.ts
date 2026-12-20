const PEOPLE = ["Ines", "Marta", "the keeper", "her brother", "the old captain", "nobody"];
const DID = ["walked down to", "looked back at", "said nothing about", "had never trusted", "waited beside", "thought of"];
const PLACES = ["the harbour", "the long wall", "a window full of rain", "the last house on the road", "the lamp", "the cold kitchen"];
const ENDINGS = [
  "while the tide went out.", "because the letter had not come.", "and the gulls went quiet.", "as if it were any other morning.",
  "until the light failed.", "though it was late, and the road was empty.",
];

/** Paragraphs of plain prose of about this many words, the same every time. */
export function prose(words: number, seed = 1): string[] {
  const paragraphs: string[] = [];
  let next = seed;
  const pick = (list: string[]) => list[(next = (next * 48_271) % 2_147_483_647) % list.length];
  for (let count = 0; count < words; ) {
    const sentences = Array.from({ length: 3 + (next % 4) }, () => {
      const sentence = `${pick(PEOPLE)} ${pick(DID)} ${pick(PLACES)} ${pick(ENDINGS)}`;
      return sentence[0].toUpperCase() + sentence.slice(1);
    });
    const paragraph = sentences.join(" ");
    paragraphs.push(paragraph);
    count += paragraph.split(" ").length;
  }
  return paragraphs;
}
