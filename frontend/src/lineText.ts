import type { TextAlternativeDTO, WordDTO } from "./types";

/**
 * ALTO lines carry no text of their own: it is rebuilt from String, SP and HYP.
 * `separators[i]` precedes word i and the last entry follows the last word.
 */
export function reconstructedLineText(words: WordDTO[], separators: string[]): TextAlternativeDTO[] {
  const text = separators
    .map((separator, index) => separator + (words[index]?.text_alternatives.find((entry) => entry.kind === "primary")?.text ?? ""))
    .join("");
  return text ? [{ text, confidence: null, kind: "reconstructed" }] : [];
}
