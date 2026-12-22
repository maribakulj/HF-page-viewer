import { describe, expect, it } from "vitest";

import { comparableText, comparePages, editDistance } from "./ocrComparison";
import type { OverlayNode, PageDTO } from "./types";

type Entry = [text: string, x: number, width: number, y?: number, height?: number];

const page = (width = 1000, height = 500): PageDTO => ({
  element_id: "p", width, height, measurement_unit: "pixel", image_reference: null, language: null,
  other_languages: [], rotation: null, regions: [], reading_order: null, source_ref: null,
});
const source = (entries: Entry[], kind: OverlayNode["kind"] = "word", at = page()) => ({
  page: at,
  nodes: entries.map(([text, x, width, y = 0, height = 40], index): OverlayNode => ({
    key: `${kind}:${index}`, elementId: `${index}`, kind, subtype: null, baseline: null, text, confidence: null, sourceRef: null,
    geometry: { kind: "bbox", x, y, width, height },
  })),
});
const strict = { ignoreCaseAndPunctuation: false };
const summary = (left: Entry[], right: Entry[], options = strict) => comparePages(source(left), source(right), options)
  .groups.map((group) => [group.kind, group.referenceText, group.candidateText]);

describe("OCR comparison", () => {
  it("matches by position, whatever the order of the other document", () => {
    expect(summary([["le", 0, 50], ["pont", 60, 100]], [["pont", 62, 98], ["le", 0, 50]])).toEqual([["same", "le", "le"], ["same", "pont", "pont"]]);
  });

  it("separates reading differences from segmentation differences", () => {
    expect(summary(
      [["aujourd'hui", 0, 200], ["dela", 210, 100], ["ville", 320, 100]],
      [["aujourd'", 0, 120], ["hui", 125, 75], ["de", 210, 45], ["la", 260, 50], ["vilIe", 320, 100]],
    )).toEqual([["segmentation", "aujourd'hui", "aujourd' hui"], ["segmentation", "dela", "de la"], ["different", "ville", "vilIe"]]);
  });

  it("reports what only one engine saw, next to its neighbour", () => {
    expect(summary([["a", 0, 50], ["b", 100, 50], ["c", 300, 50]], [["a", 0, 50], ["x", 200, 50], ["c", 300, 50]]))
      .toEqual([["same", "a", "a"], ["added", "", "x"], ["missing", "b", ""], ["same", "c", "c"]]);
    expect(summary([["b", 100, 50]], [["x", 0, 50], ["b", 100, 50]]).map(([kind]) => kind)).toEqual(["added", "same"]);
  });

  it("does not let one loose box swallow neighbours that were read correctly", () => {
    const words: Entry[] = [["un", 0, 50], ["deux", 60, 50], ["trois", 120, 50]];
    expect(summary(words, [["un", 0, 50], ["deux", 0, 170], ["trois", 120, 50]]).map(([kind]) => kind)).toEqual(["same", "same", "same"]);
  });

  it("compares pages in different units and warns when their shapes differ", () => {
    const left = source([["mot", 100, 200, 100, 40]]);
    const half = comparePages(left, source([["mot", 50, 100, 50, 20]], "word", page(500, 250)), strict);
    expect(half.counts.same).toBe(1);
    expect(half.shapeMismatch).toBe(false);
    expect(comparePages(left, source([], "word", page(500, 900)), strict).shapeMismatch).toBe(true);
  });

  it("falls back to lines when one document has no words", () => {
    const words = source([["a", 0, 50]]);
    const lines = source([["une ligne", 0, 500]], "line");
    const both = { page: page(), nodes: [...source([["une Iigne", 0, 500]], "line").nodes, ...words.nodes] };
    const result = comparePages(both, lines, strict);
    expect(result.level).toBe("line");
    expect(result.groups.map((group) => group.kind)).toEqual(["different"]);
    expect(result.characterDifferenceRate).toBeCloseTo(1 / 8);
  });

  it("counts edited characters over the loaded text", () => {
    const result = comparePages(source([["chat", 0, 50], ["noir", 100, 50]]), source([["chot", 0, 50], ["et", 200, 50]]), strict);
    expect(result.counts).toEqual({ same: 0, segmentation: 0, different: 1, missing: 1, added: 1 });
    expect(result.characterDifferenceRate).toBeCloseTo((1 + 4 + 2) / 8);
    expect(comparePages(source([]), source([["a", 0, 5]]), strict).characterDifferenceRate).toBeNull();
  });

  it("can ignore case and punctuation, but never accents", () => {
    const loose = { ignoreCaseAndPunctuation: true };
    expect(summary([["Paris,", 0, 50], ["été", 60, 50]], [["paris", 0, 50], ["ete", 60, 50]], loose).map(([kind]) => kind)).toEqual(["same", "different"]);
    expect(comparableText("L\u2019E\u0301té !", loose)).toBe("lété");
  });

  it("computes edit distances on characters, not on code units", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("a𝒳b", "ab")).toBe(1);
    expect(editDistance("", "abc")).toBe(3);
  });

  it("survives corrupt coordinates", () => {
    const corrupt: Entry[] = [["a", 0, 50], ["b", 4294967295, 4294967295], ["c", 100, 4294967295]];
    expect(summary(corrupt, corrupt).map(([kind]) => kind)).toEqual(["same", "same", "same"]);
    expect(summary([["a", 0, 50]], corrupt).map(([kind]) => kind)).toEqual(["same", "added", "added"]);
  });

  it("handles a dense page quickly", () => {
    const entries = Array.from({ length: 40_000 }, (_, index): Entry => [`mot${index}`, (index % 100) * 60, 55, Math.floor(index / 100) * 22, 18]);
    const at = page(6000, 8800);
    const started = performance.now();
    const result = comparePages(source(entries, "word", at), source(entries.map(([text, ...rest], index) => [index % 10 ? text : `${text}x`, ...rest]), "word", at), strict);
    expect(result.counts).toMatchObject({ same: 36_000, different: 4_000 });
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
