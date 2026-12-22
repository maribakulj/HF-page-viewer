import { MAX_SCALE_DIFFERENCE, relativeScaleDifference } from "./pageModel";
import { geometryBounds } from "./renderPolicy";
import type { RenderWindow } from "./renderPolicy";
import type { BBoxDTO, OverlayNode, PageDTO } from "./types";

/**
 * - same: one box on each side, same text;
 * - segmentation: same characters, cut into boxes differently;
 * - different: the texts differ;
 * - missing: only in the loaded document;
 * - added: only in the comparison document.
 */
export type ComparisonKind = "same" | "segmentation" | "different" | "missing" | "added";

export type ComparisonGroup = {
  key: string;
  kind: ComparisonKind;
  referenceText: string;
  candidateText: string;
  /** Keys of the elements of the loaded document, selectable in the viewer. */
  nodeKeys: string[];
  /** Extent of both readings, in the units of the loaded page. */
  extent: BBoxDTO;
  distance: number;
};

export type OcrComparison = {
  level: "word" | "line";
  groups: ComparisonGroup[];
  counts: Record<ComparisonKind, number>;
  /** Elements without usable geometry, which cannot be matched by position. */
  unplaced: number;
  referenceCharacters: number;
  /** Edited characters over the characters of the loaded document. Null when it has no text. */
  characterDifferenceRate: number | null;
  /** True when the two pages have different proportions, so that positions may not correspond. */
  shapeMismatch: boolean;
};

export type ComparisonOptions = { ignoreCaseAndPunctuation: boolean };

type Unit = { key: string; text: string; compact: string; bounds: RenderWindow; area: number };

/** Boxes belong together when they share this part of the smaller one. */
const MIN_SHARED_AREA = 0.5;
/** Beyond this size an exact edit distance would freeze the page; the longer length is used instead. */
const MAX_DISTANCE_CELLS = 25_000_000;
/** A box covering more grid cells, often because of a corrupt coordinate, is compared with every other. */
const MAX_GRID_CELLS = 2_000;

/** Spaces are ignored: where words are cut is reported as segmentation, not as a reading error. */
export function comparableText(text: string, options: ComparisonOptions): string {
  const compact = text.normalize("NFC").replace(/\s+/gu, "");
  return options.ignoreCaseAndPunctuation ? compact.toLocaleLowerCase().replace(/[\p{P}\p{S}]/gu, "") : compact;
}

export function editDistance(left: string, right: string): number {
  let a = [...left];
  let b = [...right];
  while (a.length && b.length && a[a.length - 1] === b[b.length - 1]) { a.pop(); b.pop(); }
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  a = a.slice(start);
  b = b.slice(start);
  if (!a.length || !b.length) return a.length + b.length;
  if (a.length * b.length > MAX_DISTANCE_CELLS) return Math.max(a.length, b.length);

  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

function pageScale(reference: PageDTO, candidate: PageDTO): { x: number; y: number; mismatch: boolean } {
  const { width, height } = reference;
  if (!width || !height || !candidate.width || !candidate.height || width <= 0 || height <= 0 || candidate.width <= 0 || candidate.height <= 0) {
    return { x: 1, y: 1, mismatch: false };
  }
  return {
    x: width / candidate.width,
    y: height / candidate.height,
    mismatch: relativeScaleDifference({ width: candidate.width, height: candidate.height }, { width, height }) > MAX_SCALE_DIFFERENCE,
  };
}

function unitsOf(nodes: OverlayNode[], level: "word" | "line", scale: { x: number; y: number }, options: ComparisonOptions): { units: Unit[]; unplaced: number } {
  let unplaced = 0;
  const units = nodes.filter((node) => node.kind === level).flatMap((node) => {
    const bounds = geometryBounds(node.geometry);
    const scaled = bounds && { minX: bounds.minX * scale.x, minY: bounds.minY * scale.y, maxX: bounds.maxX * scale.x, maxY: bounds.maxY * scale.y };
    const area = scaled ? (scaled.maxX - scaled.minX) * (scaled.maxY - scaled.minY) : 0;
    if (!scaled || !(area > 0)) {
      unplaced += 1;
      return [];
    }
    const text = node.text?.trim() ?? "";
    return [{ key: node.key, text, compact: comparableText(text, options), bounds: scaled, area }];
  });
  return { units, unplaced };
}

function sharedArea(left: RenderWindow, right: RenderWindow): number {
  const width = Math.min(left.maxX, right.maxX) - Math.max(left.minX, right.minX);
  const height = Math.min(left.maxY, right.maxY) - Math.max(left.minY, right.minY);
  return width > 0 && height > 0 ? width * height : 0;
}

type Link = { reference: number; candidate: number; similarity: number };

/** Pairs of boxes covering each other, found through a grid so that dense pages stay fast. */
function overlappingPairs(references: Unit[], candidates: Unit[]): Link[] {
  if (!references.length || !candidates.length) return [];
  const heights = candidates.map((unit) => unit.bounds.maxY - unit.bounds.minY).sort((left, right) => left - right);
  const cell = heights[Math.floor(heights.length / 2)] * 3;
  const cellsOf = (bounds: RenderWindow): string[] | null => {
    const rows = Math.floor(bounds.maxY / cell) - Math.floor(bounds.minY / cell) + 1;
    const columns = Math.floor(bounds.maxX / cell) - Math.floor(bounds.minX / cell) + 1;
    if (!(rows * columns <= MAX_GRID_CELLS)) return null;
    const cells: string[] = [];
    for (let row = Math.floor(bounds.minY / cell); row <= Math.floor(bounds.maxY / cell); row += 1) {
      for (let column = Math.floor(bounds.minX / cell); column <= Math.floor(bounds.maxX / cell); column += 1) cells.push(`${column}:${row}`);
    }
    return cells;
  };
  const grid = new Map<string, number[]>();
  const oversized: number[] = [];
  candidates.forEach((unit, index) => {
    const cells = cellsOf(unit.bounds);
    if (!cells) oversized.push(index);
    for (const key of cells ?? []) {
      const bucket = grid.get(key);
      if (bucket) bucket.push(index);
      else grid.set(key, [index]);
    }
  });

  const links: Link[] = [];
  references.forEach((unit, reference) => {
    const cells = cellsOf(unit.bounds);
    const nearby = cells ? new Set([...cells.flatMap((key) => grid.get(key) ?? []), ...oversized]) : candidates.keys();
    for (const candidate of nearby) {
      const other = candidates[candidate];
      const shared = sharedArea(unit.bounds, other.bounds);
      if (shared / Math.min(unit.area, other.area) < MIN_SHARED_AREA) continue;
      links.push({ reference, candidate, similarity: shared / (unit.area + other.area - shared) });
    }
  });
  return links;
}

function extentOf(units: Unit[]): BBoxDTO {
  const minX = Math.min(...units.map((unit) => unit.bounds.minX));
  const minY = Math.min(...units.map((unit) => unit.bounds.minY));
  const maxX = Math.max(...units.map((unit) => unit.bounds.maxX));
  const maxY = Math.max(...units.map((unit) => unit.bounds.maxY));
  return { kind: "bbox", x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function classify(references: Unit[], candidates: Unit[]): Pick<ComparisonGroup, "kind" | "distance"> {
  const left = references.map((unit) => unit.compact).join("");
  const right = candidates.map((unit) => unit.compact).join("");
  const distance = editDistance(left, right);
  if (!candidates.length) return { kind: "missing", distance };
  if (!references.length) return { kind: "added", distance };
  if (left !== right) return { kind: "different", distance };
  return { kind: references.length === 1 && candidates.length === 1 ? "same" : "segmentation", distance };
}

/**
 * Compares two readings of one page. Boxes are matched by position, never by reading order, so engines
 * that disagree on order or on word boundaries can still be compared. Lines are used when either
 * document has no words.
 */
export function comparePages(
  reference: { page: PageDTO; nodes: OverlayNode[] },
  candidate: { page: PageDTO; nodes: OverlayNode[] },
  options: ComparisonOptions,
): OcrComparison {
  const hasWords = (nodes: OverlayNode[]): boolean => nodes.some((node) => node.kind === "word");
  const level = hasWords(reference.nodes) && hasWords(candidate.nodes) ? "word" : "line";
  const scale = pageScale(reference.page, candidate.page);
  const left = unitsOf(reference.nodes, level, { x: 1, y: 1 }, options);
  const right = unitsOf(candidate.nodes, level, scale, options);
  const links = overlappingPairs(left.units, right.units);

  // Identical readings are paired first: a loose box must not chain correct neighbours into one group.
  const pairedReferences = new Map<number, number>();
  const pairedCandidates = new Set<number>();
  for (const link of links.filter((entry) => left.units[entry.reference].compact === right.units[entry.candidate].compact).sort((a, b) => b.similarity - a.similarity)) {
    if (pairedReferences.has(link.reference) || pairedCandidates.has(link.candidate)) continue;
    pairedReferences.set(link.reference, link.candidate);
    pairedCandidates.add(link.candidate);
  }

  // The rest is grouped by connected boxes, whatever the number on each side.
  const offset = left.units.length;
  const parents = Array.from({ length: offset + right.units.length }, (_, index) => index);
  const root = (index: number): number => {
    let current = index;
    while (parents[current] !== current) {
      parents[current] = parents[parents[current]];
      current = parents[current];
    }
    return current;
  };
  for (const [from, to] of pairedReferences) parents[root(offset + to)] = root(from);
  for (const link of links) {
    if (pairedReferences.has(link.reference) || pairedCandidates.has(link.candidate)) continue;
    const from = root(link.reference);
    const to = root(offset + link.candidate);
    // The smallest index stays the root, so groups keep the order of the loaded document.
    parents[Math.max(from, to)] = Math.min(from, to);
  }

  const members = new Map<number, { references: Unit[]; candidates: Unit[]; order: number }>();
  const memberOf = (index: number, order: number) => {
    const key = root(index);
    let entry = members.get(key);
    if (!entry) {
      entry = { references: [], candidates: [], order };
      members.set(key, entry);
    }
    return entry;
  };
  left.units.forEach((unit, index) => memberOf(index, index).references.push(unit));
  // An added element is listed after the one that precedes it in its own document.
  let order = -1;
  right.units.forEach((unit, index) => {
    const entry = memberOf(offset + index, order);
    entry.candidates.push(unit);
    order = entry.order;
  });

  const counts: Record<ComparisonKind, number> = { same: 0, segmentation: 0, different: 0, missing: 0, added: 0 };
  let totalDistance = 0;
  const groups = [...members.values()].sort((a, b) => a.order - b.order || b.references.length - a.references.length).map((entry): ComparisonGroup => {
    const { kind, distance } = classify(entry.references, entry.candidates);
    counts[kind] += 1;
    totalDistance += distance;
    const join = (units: Unit[]): string => units.map((unit) => unit.text).filter(Boolean).join(" ");
    return {
      key: entry.references[0]?.key ?? `added:${entry.candidates[0].key}`,
      kind,
      referenceText: join(entry.references),
      candidateText: join(entry.candidates),
      nodeKeys: entry.references.map((unit) => unit.key),
      extent: extentOf([...entry.references, ...entry.candidates]),
      distance,
    };
  });
  const referenceCharacters = left.units.reduce((total, unit) => total + [...unit.compact].length, 0);
  return {
    level,
    groups,
    counts,
    unplaced: left.unplaced + right.unplaced,
    referenceCharacters,
    characterDifferenceRate: referenceCharacters ? totalDistance / referenceCharacters : null,
    shapeMismatch: scale.mismatch,
  };
}
