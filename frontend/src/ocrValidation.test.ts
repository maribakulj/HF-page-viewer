import { describe, expect, it } from "vitest";

import { parseAltoString } from "./altoParser";
import { ocrValidationFindings, overlapRatio } from "./ocrValidation";
import { geometryBounds } from "./renderPolicy";
import type { GeometryDTO } from "./types";

type Box = [x: number, y: number, width: number, height: number];
const box = ([x, y, width, height]: Box): string => `HPOS="${x}" VPOS="${y}" WIDTH="${width}" HEIGHT="${height}"`;
const word = (id: string, at: Box, confidence = 0.9): string => `<String ID="${id}" CONTENT="${id}" WC="${confidence}" ${box(at)}/>`;
const line = (id: string, at: Box, words = ""): string => `<TextLine ID="${id}" ${box(at)}>${words}</TextLine>`;
const found = (lines: string): [string, string | null][] => ocrValidationFindings(parseAltoString(
  `<alto xmlns="http://www.loc.gov/standards/alto/ns-v4#"><Layout><Page ID="p" WIDTH="1000" HEIGHT="1000"><PrintSpace><TextBlock ID="b">${lines}</TextBlock></PrintSpace></Page></Layout></alto>`,
)).map((finding) => [finding.rule_id, finding.target.element_id]);

describe("OCR defect rules", () => {
  it("stays silent on ordinary text, touching boxes and loose line heights", () => {
    expect(found([
      line("l1", [0, 0, 500, 40], word("a", [0, 5, 100, 30]) + word("b", [98, 0, 100, 40]) + word("c", [210, 20, 8, 10])),
      line("l2", [0, 30, 500, 40]),
    ].join(""))).toEqual([]);
  });

  it("reports words and lines that cover each other", () => {
    expect(found([
      line("l1", [0, 0, 500, 40], word("a", [0, 0, 100, 40]) + word("b", [60, 0, 100, 40])),
      line("l2", [0, 20, 500, 40]),
    ].join(""))).toEqual([["OCR.WORD_OVERLAP", "b"], ["OCR.LINE_OVERLAP", "l2"]]);
  });

  it("reports merged lines and boxes that are too high for their line", () => {
    const lines = [0, 1, 2, 3, 4].map((index) => line(`l${index}`, [0, index * 100, 500, index === 4 ? 90 : 40]));
    expect(found(lines.join(""))).toEqual([["OCR.HEIGHT_OUTLIER", "l4"]]);
    expect(found(line("l", [0, 0, 900, 40], [0, 1, 2, 3].map((index) => word(`w${index}`, [index * 200, 0, 100, index === 3 ? 110 : 40])).join(""))))
      .toEqual([["OCR.HEIGHT_OUTLIER", "w3"]]);
  });

  it("reports unsure words, but treats a page full of zeros as missing information", () => {
    const words = (confidence: (index: number) => number): string => line("l", [0, 0, 1000, 40], Array.from({ length: 12 }, (_, index) => word(`w${index}`, [index * 80, 0, 70, 40], confidence(index))).join(""));
    expect(found(words((index) => index === 3 ? 0.49 : 0.5))).toEqual([["OCR.LOW_CONFIDENCE", "w3"]]);
    expect(found(words(() => 0))).toEqual([["OCR.CONFIDENCE_UNINFORMATIVE", "p"]]);
  });

  it("measures skewed polygons by their shape, not by their envelope", () => {
    const strip = (offset: number): { geometry: GeometryDTO; bounds: NonNullable<ReturnType<typeof geometryBounds>> } => {
      const geometry: GeometryDTO = { kind: "polygon", points: [{ x: 0, y: offset }, { x: 1000, y: offset + 100 }, { x: 1000, y: offset + 130 }, { x: 0, y: offset + 30 }] };
      return { geometry, bounds: geometryBounds(geometry)! };
    };
    expect(overlapRatio(strip(0), strip(40))).toBe(0);
    expect(overlapRatio(strip(0), strip(6))).toBeGreaterThan(0.6);
  });
});
