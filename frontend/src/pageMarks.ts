import type { SheetTransform } from "./blankSheet";
import { geometryBounds } from "./renderPolicy";
import type { GeometryDTO } from "./types";

/** A coloured area drawn over the page by a review panel. */
export type PageMark = { geometry: GeometryDTO; color: string };

/** Marks stay at least this large on screen, so that a single word is visible at Fit page. */
const MIN_MARK_PIXELS = 6;

export function drawMarks({ context, viewportWidth, viewportHeight, pixelRatio, marks, transform }: {
  context: CanvasRenderingContext2D;
  viewportWidth: number;
  viewportHeight: number;
  pixelRatio: number;
  marks: PageMark[];
  transform: SheetTransform;
}): void {
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, viewportWidth, viewportHeight);
  const { left, top, scaleX, scaleY } = transform;
  // One path per colour: thousands of marks then cost two canvas calls instead of thousands.
  const paths = new Map<string, Path2D>();
  for (const { geometry, color } of marks) {
    const bounds = geometryBounds(geometry);
    if (!bounds) continue;
    let x = left + bounds.minX * scaleX;
    let y = top + bounds.minY * scaleY;
    let width = (bounds.maxX - bounds.minX) * scaleX;
    let height = (bounds.maxY - bounds.minY) * scaleY;
    if (x > viewportWidth || y > viewportHeight || x + width < 0 || y + height < 0) continue;
    let path = paths.get(color);
    if (!path) {
      path = new Path2D();
      paths.set(color, path);
    }
    if (geometry.kind === "polygon" && width >= MIN_MARK_PIXELS && height >= MIN_MARK_PIXELS) {
      geometry.points.forEach((point, index) => {
        const px = left + point.x * scaleX;
        const py = top + point.y * scaleY;
        if (index) path.lineTo(px, py);
        else path.moveTo(px, py);
      });
      path.closePath();
      continue;
    }
    if (width < MIN_MARK_PIXELS) { x -= (MIN_MARK_PIXELS - width) / 2; width = MIN_MARK_PIXELS; }
    if (height < MIN_MARK_PIXELS) { y -= (MIN_MARK_PIXELS - height) / 2; height = MIN_MARK_PIXELS; }
    path.rect(x, y, width, height);
  }
  context.lineWidth = 1.5;
  for (const [color, path] of paths) {
    context.fillStyle = color;
    context.strokeStyle = color;
    context.globalAlpha = 0.2;
    context.fill(path);
    context.globalAlpha = 0.9;
    context.stroke(path);
  }
  context.globalAlpha = 1;
}
