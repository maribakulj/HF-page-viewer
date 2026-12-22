import type { AlignmentStatus } from "./pageModel";
import { geometryBounds } from "./renderPolicy";
import type { RenderWindow } from "./renderPolicy";
import type { GeometryDTO, ImageInfo, LayerState, OverlayNode, PageDTO } from "./types";

/** What lies under the overlay: the scan, a dimmed scan, or white paper carrying the OCR text. */
export type PageBackground = "scan" | "faded" | "blank";

export type ConfidenceTone = "high" | "medium" | "low" | "unknown" | "empty";

export type SheetItem = {
  geometry: GeometryDTO;
  bounds: RenderWindow;
  text: string;
  tone: ConfidenceTone;
};

export type SheetTransform = { left: number; top: number; scaleX: number; scaleY: number };

export const MEDIUM_CONFIDENCE = 0.8;
export const LOW_CONFIDENCE = 0.5;

/** Below this on-screen height text is unreadable, so solid bars are drawn instead. */
const MIN_TEXT_PIXELS = 5;
const REFERENCE_FONT_PIXELS = 100;
const SCAN_VEIL_OPACITY = 0.75;

export const TONE_COLORS: Record<ConfidenceTone, { ink: string; box: string; bar: string }> = {
  high: { ink: "#111827", box: "rgba(56,189,248,.12)", bar: "rgba(17,24,39,.42)" },
  unknown: { ink: "#111827", box: "rgba(56,189,248,.12)", bar: "rgba(17,24,39,.42)" },
  medium: { ink: "#b45309", box: "rgba(245,158,11,.20)", bar: "rgba(217,119,6,.62)" },
  low: { ink: "#dc2626", box: "rgba(239,68,68,.20)", bar: "rgba(220,38,38,.70)" },
  empty: { ink: "#a21caf", box: "rgba(192,38,211,.32)", bar: "rgba(192,38,211,.70)" },
};

export function confidenceTone(text: string | null, confidence: number | null): ConfidenceTone {
  if (!text?.trim()) return "empty";
  if (confidence == null) return "unknown";
  if (confidence < LOW_CONFIDENCE) return "low";
  return confidence < MEDIUM_CONFIDENCE ? "medium" : "high";
}

/** Words, plus the text of lines that are not segmented into words. Follows the layer switches. */
export function sheetItems(nodes: OverlayNode[], layers: LayerState): SheetItem[] {
  return nodes.flatMap((node, index) => {
    // flattenPage lists every word directly after its line.
    const wordlessLine = node.kind === "line" && nodes[index + 1]?.kind !== "word" && Boolean(node.text?.trim());
    if (!(node.kind === "word" && layers.words) && !(wordlessLine && layers.lines)) return [];
    const bounds = geometryBounds(node.geometry);
    if (!node.geometry || !bounds) return [];
    return [{ geometry: node.geometry, bounds, text: node.text?.trim() ?? "", tone: confidenceTone(node.text, node.confidence) }];
  });
}

export type BlankSheet = { image: ImageInfo; page: PageDTO; alignment: AlignmentStatus };

/**
 * Stand-in for a missing raster, in the XML's own units, so geometry needs no pixel conversion.
 * Pages without usable dimensions fall back to the extent of their geometry.
 */
export function createBlankSheet(page: PageDTO | null, nodes: OverlayNode[]): BlankSheet | null {
  if (!page) return null;
  let { width, height } = page;
  const encoded = Boolean(width && height && width > 0 && height > 0);
  if (!encoded) {
    width = 0;
    height = 0;
    for (const node of nodes) {
      const bounds = geometryBounds(node.geometry);
      if (!bounds) continue;
      width = Math.max(width, bounds.maxX);
      height = Math.max(height, bounds.maxY);
    }
  }
  if (!width || !height) return null;
  return {
    image: { url: "", name: "Blank sheet", width, height, source_kind: "sheet" },
    page: encoded ? page : { ...page, width, height },
    alignment: {
      kind: "ready",
      canRender: true,
      message: encoded
        ? "Blank sheet: XML geometry and text only, no image involved."
        : "Blank sheet sized from the geometry, because the XML page dimensions are missing or invalid.",
    },
  };
}

function tracePolygon(context: CanvasRenderingContext2D, geometry: GeometryDTO, transform: SheetTransform): void {
  if (geometry.kind !== "polygon") return;
  context.beginPath();
  for (const point of geometry.points) {
    context.lineTo(transform.left + point.x * transform.scaleX, transform.top + point.y * transform.scaleY);
  }
  context.closePath();
}

/**
 * Passive layer drawn on one canvas: it can show every word from the overview zoom, which the
 * interactive SVG cannot afford on dense pages.
 */
export function drawSheet({
  context,
  viewportWidth,
  viewportHeight,
  pixelRatio,
  background,
  items,
  transform,
  pageWidth,
  pageHeight,
  textWidths,
}: {
  context: CanvasRenderingContext2D;
  viewportWidth: number;
  viewportHeight: number;
  pixelRatio: number;
  background: Exclude<PageBackground, "scan">;
  items: SheetItem[];
  transform: SheetTransform;
  pageWidth: number;
  pageHeight: number;
  textWidths: Map<string, number>;
}): void {
  const { left, top, scaleX, scaleY } = transform;
  const resetTransform = (): void => context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  resetTransform();
  context.clearRect(0, 0, viewportWidth, viewportHeight);
  context.fillStyle = background === "blank" ? "#fff" : `rgba(255,255,255,${SCAN_VEIL_OPACITY})`;
  context.fillRect(left, top, pageWidth * scaleX, pageHeight * scaleY);
  context.font = `${REFERENCE_FONT_PIXELS}px Georgia, "Times New Roman", serif`;
  context.textBaseline = "alphabetic";
  context.textAlign = "left";

  const readable: { item: SheetItem; x: number; y: number; width: number; height: number }[] = [];
  for (const item of items) {
    const x = left + item.bounds.minX * scaleX;
    const y = top + item.bounds.minY * scaleY;
    const width = (item.bounds.maxX - item.bounds.minX) * scaleX;
    const height = (item.bounds.maxY - item.bounds.minY) * scaleY;
    if (x > viewportWidth || y > viewportHeight || x + width < 0 || y + height < 0) continue;
    const showText = background === "blank" && height >= MIN_TEXT_PIXELS;
    const colors = TONE_COLORS[item.tone];
    context.fillStyle = background === "blank" && !showText ? colors.bar : colors.box;
    if (item.geometry.kind === "bbox") {
      context.fillRect(x, y, width, height);
    } else {
      tracePolygon(context, item.geometry, transform);
      context.fill();
    }
    if (showText && item.text && width > 0) readable.push({ item, x, y, width, height });
  }

  // Text goes last so that overlapping boxes never hide it.
  for (const { item, x, y, width, height } of readable) {
    let measured = textWidths.get(item.text);
    if (measured == null) {
      measured = context.measureText(item.text).width;
      textWidths.set(item.text, measured);
    }
    if (measured <= 0) continue;
    context.setTransform(
      pixelRatio * width / measured, 0,
      0, pixelRatio * height * 0.85 / REFERENCE_FONT_PIXELS,
      pixelRatio * x, pixelRatio * (y + height * 0.78),
    );
    context.fillStyle = TONE_COLORS[item.tone].ink;
    context.fillText(item.text, 0, 0);
  }
  resetTransform();
}
