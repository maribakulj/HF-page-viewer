import { LOW_CONFIDENCE } from "./blankSheet";
import { geometryContainsPoint } from "./inspectGeometry";
import { geometryBounds } from "./renderPolicy";
import type { RenderWindow } from "./renderPolicy";
import type { GeometryDTO, PageDocumentDTO, RegionDTO, SourceRefDTO, TextLineDTO, WordDTO } from "./types";
import type { ValidationFinding, ValidationTarget } from "./validation";

/** Two words of a line collide when they share this part of the narrower width and shorter height. */
const WORD_OVERLAP_WIDTH = 0.25;
const WORD_OVERLAP_HEIGHT = 0.5;
/** Ascenders and descenders make neighbouring line boxes touch, so only a large shared area counts. */
const LINE_OVERLAP_AREA = 0.4;
const LINE_HEIGHT_RATIO = 2;
const WORD_HEIGHT_RATIO = 2.5;
const MIN_LINES_FOR_MEDIAN = 5;
const MIN_WORDS_FOR_MEDIAN = 4;
const MIN_WORDS_WITHOUT_CONFIDENCE = 10;

export const OCR_RULE_IDS = [
  "OCR.WORD_OVERLAP",
  "OCR.LINE_OVERLAP",
  "OCR.HEIGHT_OUTLIER",
  "OCR.LOW_CONFIDENCE",
  "OCR.CONFIDENCE_UNINFORMATIVE",
] as const;

type Placed<T> = { element: T; geometry: GeometryDTO; bounds: RenderWindow };

function placed<T extends { geometry: GeometryDTO | null }>(elements: T[]): Placed<T>[] {
  return elements.flatMap((element) => {
    const bounds = geometryBounds(element.geometry);
    return element.geometry && bounds && bounds.maxX > bounds.minX && bounds.maxY > bounds.minY
      ? [{ element, geometry: element.geometry, bounds }]
      : [];
  });
}

const heightOf = (bounds: RenderWindow): number => bounds.maxY - bounds.minY;
const widthOf = (bounds: RenderWindow): number => bounds.maxX - bounds.minX;
const round = (value: number): number => Math.round(value * 100) / 100;

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function sharedLength(leftMin: number, leftMax: number, rightMin: number, rightMax: number): number {
  return Math.max(0, Math.min(leftMax, rightMax) - Math.max(leftMin, rightMin));
}

/** Part of the smaller shape covered by the other. Polygons are sampled, because skewed envelopes overlap. */
export function overlapRatio(left: { geometry: GeometryDTO; bounds: RenderWindow }, right: { geometry: GeometryDTO; bounds: RenderWindow }): number {
  const width = sharedLength(left.bounds.minX, left.bounds.maxX, right.bounds.minX, right.bounds.maxX);
  const height = sharedLength(left.bounds.minY, left.bounds.maxY, right.bounds.minY, right.bounds.maxY);
  const leftArea = widthOf(left.bounds) * heightOf(left.bounds);
  const rightArea = widthOf(right.bounds) * heightOf(right.bounds);
  const [small, large] = leftArea <= rightArea ? [left, right] : [right, left];
  const envelope = (width * height) / Math.min(leftArea, rightArea);
  if (envelope === 0 || (left.geometry.kind === "bbox" && right.geometry.kind === "bbox")) return envelope;

  const columns = 40;
  const rows = 10;
  let inside = 0;
  let shared = 0;
  for (let column = 0; column < columns; column += 1) {
    for (let row = 0; row < rows; row += 1) {
      const point = {
        x: small.bounds.minX + ((column + 0.5) / columns) * widthOf(small.bounds),
        y: small.bounds.minY + ((row + 0.5) / rows) * heightOf(small.bounds),
      };
      if (!geometryContainsPoint(small.geometry, point)) continue;
      inside += 1;
      if (geometryContainsPoint(large.geometry, point)) shared += 1;
    }
  }
  return inside ? shared / inside : envelope;
}

function targetOf(kind: "line" | "word", element: { element_id: string; source_ref: SourceRefDTO | null }, pageIndex: number): ValidationTarget {
  const path = element.source_ref?.path ?? null;
  return { page_index: pageIndex, element_id: element.element_id, node_key: `${kind}:${path ?? element.element_id}`, source_path: path };
}

const wordText = (word: WordDTO): string => word.text_alternatives[0]?.text.trim() ?? "";

function wordOverlaps(line: TextLineDTO, words: Placed<WordDTO>[], pageIndex: number): ValidationFinding[] {
  const findings: ValidationFinding[] = [];
  const sorted = [...words].sort((left, right) => left.bounds.minX - right.bounds.minX);
  sorted.forEach((current, index) => {
    for (let next = index + 1; next < sorted.length && sorted[next].bounds.minX < current.bounds.maxX; next += 1) {
      const other = sorted[next];
      const width = sharedLength(current.bounds.minX, current.bounds.maxX, other.bounds.minX, other.bounds.maxX)
        / Math.min(widthOf(current.bounds), widthOf(other.bounds));
      const height = sharedLength(current.bounds.minY, current.bounds.maxY, other.bounds.minY, other.bounds.maxY)
        / Math.min(heightOf(current.bounds), heightOf(other.bounds));
      if (width < WORD_OVERLAP_WIDTH || height < WORD_OVERLAP_HEIGHT) continue;
      findings.push({
        rule_id: "OCR.WORD_OVERLAP",
        severity: "warning",
        message: `Word “${wordText(other.element)}” overlaps “${wordText(current.element)}” on the same line.`,
        target: targetOf("word", other.element, pageIndex),
        evidence: { line: line.element_id, other_word: current.element.element_id, width_ratio: round(width), height_ratio: round(height) },
        remediation: "Check for a duplicated word or a wrong word boundary.",
      });
    }
  });
  return findings;
}

function heightOutliers<T extends { element_id: string; source_ref: SourceRefDTO | null }>(
  kind: "line" | "word", items: Placed<T>[], minimum: number, ratio: number, pageIndex: number,
): ValidationFinding[] {
  if (items.length < minimum) return [];
  const typical = median(items.map((item) => heightOf(item.bounds)));
  return items.filter((item) => heightOf(item.bounds) > typical * ratio).map((item) => ({
    rule_id: "OCR.HEIGHT_OUTLIER",
    severity: "info",
    message: `${kind === "line" ? "Line" : "Word"} ${item.element.element_id} is ${(heightOf(item.bounds) / typical).toFixed(1)} times as high as its neighbours.`,
    target: targetOf(kind, item.element, pageIndex),
    evidence: { height: round(heightOf(item.bounds)), median_height: round(typical), threshold_ratio: ratio },
    remediation: kind === "line" ? "Check whether several lines were merged into one." : "Check whether the box takes in a neighbouring line. A drop capital is legitimate.",
  }));
}

function lineOverlaps(lines: Placed<TextLineDTO>[], pageIndex: number): ValidationFinding[] {
  const findings: ValidationFinding[] = [];
  const sorted = [...lines].sort((left, right) => left.bounds.minY - right.bounds.minY);
  sorted.forEach((current, index) => {
    for (let next = index + 1; next < sorted.length && sorted[next].bounds.minY < current.bounds.maxY; next += 1) {
      const other = sorted[next];
      const ratio = overlapRatio(current, other);
      if (ratio < LINE_OVERLAP_AREA) continue;
      findings.push({
        rule_id: "OCR.LINE_OVERLAP",
        severity: "warning",
        message: `Line ${other.element.element_id} covers ${Math.round(ratio * 100)}% of the same area as line ${current.element.element_id}.`,
        target: targetOf("line", other.element, pageIndex),
        evidence: { other_line: current.element.element_id, area_ratio: round(ratio) },
        remediation: "Check for a duplicated, shifted or merged line.",
      });
    }
  });
  return findings;
}

function confidenceFindings(words: WordDTO[], pageIndex: number, pageTarget: ValidationTarget): ValidationFinding[] {
  const scored = words.filter((word) => word.confidence != null && wordText(word));
  // Some engines write WC="0" everywhere: that is an absence of information, not thousands of bad words.
  if (scored.length >= MIN_WORDS_WITHOUT_CONFIDENCE && scored.every((word) => word.confidence === 0)) {
    return [{
      rule_id: "OCR.CONFIDENCE_UNINFORMATIVE",
      severity: "info",
      message: `All ${scored.length} encoded word confidences on this page are 0.`,
      target: pageTarget,
      evidence: { words: scored.length },
      remediation: "Treat confidence as missing, or export the engine's real scores.",
    }];
  }
  return scored.filter((word) => word.confidence! >= 0 && word.confidence! < LOW_CONFIDENCE).map((word) => ({
    rule_id: "OCR.LOW_CONFIDENCE",
    severity: "info",
    message: `“${wordText(word)}” was read with ${Math.round(word.confidence! * 100)}% confidence.`,
    target: targetOf("word", word, pageIndex),
    evidence: { confidence: word.confidence, threshold: LOW_CONFIDENCE },
    remediation: "Compare the word with the page image.",
  }));
}

/** Layout and reading defects typical of OCR output. Thresholds are reading aids, not schema rules. */
export function ocrValidationFindings(document: PageDocumentDTO): ValidationFinding[] {
  return document.pages.flatMap((page, pageIndex) => {
    const findings: ValidationFinding[] = [];
    const lines: TextLineDTO[] = [];
    const visit = (region: RegionDTO): void => {
      findings.push(...heightOutliers("line", placed(region.lines), MIN_LINES_FOR_MEDIAN, LINE_HEIGHT_RATIO, pageIndex));
      lines.push(...region.lines);
      region.regions.forEach(visit);
    };
    page.regions.forEach(visit);
    for (const line of lines) {
      const words = placed(line.words);
      findings.push(...wordOverlaps(line, words, pageIndex), ...heightOutliers("word", words, MIN_WORDS_FOR_MEDIAN, WORD_HEIGHT_RATIO, pageIndex));
    }
    findings.push(...lineOverlaps(placed(lines), pageIndex));
    findings.push(...confidenceFindings(lines.flatMap((line) => line.words), pageIndex, {
      page_index: pageIndex, element_id: page.element_id, node_key: null, source_path: page.source_ref?.path ?? null,
    }));
    return findings;
  });
}
