import { describe, expect, it } from "vitest";

import { confidenceTone, createBlankSheet, sheetItems } from "./blankSheet";
import type { LayerState, OverlayNode, PageDTO } from "./types";
import { viewerSourceKind, viewerTileSource } from "./viewerTileSource";

const layers: LayerState = { regions: true, lines: true, words: true, glyphs: false, baselines: true, readingOrder: true };

function node(kind: OverlayNode["kind"], text: string | null, x = 10, confidence: number | null = null): OverlayNode {
  return {
    key: `${kind}:${text}:${x}`, elementId: `${kind}-${x}`, kind, subtype: null, baseline: null, text, confidence, sourceRef: null,
    geometry: { kind: "bbox", x, y: 20, width: 100, height: 30 },
  };
}

function page(width: number | null, height: number | null, unit: PageDTO["measurement_unit"] = "pixel"): PageDTO {
  return {
    element_id: "p", width, height, measurement_unit: unit, image_reference: null, language: null, other_languages: [],
    rotation: null, regions: [], reading_order: null, source_ref: null,
  };
}

describe("blank sheet", () => {
  it("classifies words by confidence and flags missing text first", () => {
    expect(confidenceTone("mot", 0.95)).toBe("high");
    expect(confidenceTone("mot", 0.8)).toBe("high");
    expect(confidenceTone("mot", 0.79)).toBe("medium");
    expect(confidenceTone("mot", 0.49)).toBe("low");
    expect(confidenceTone("mot", null)).toBe("unknown");
    expect(confidenceTone("  ", 0.99)).toBe("empty");
  });

  it("draws words, and lines only when they carry text without words", () => {
    const nodes = [node("region", null), node("line", "un mot"), node("word", "un"), node("word", null, 60), node("line", "ligne seule"), node("line", null, 5)];
    expect(sheetItems(nodes, layers).map((item) => item.text)).toEqual(["un", "", "ligne seule"]);
    expect(sheetItems(nodes, { ...layers, words: false }).map((item) => item.text)).toEqual(["ligne seule"]);
    expect(sheetItems(nodes, { ...layers, lines: false }).map((item) => item.text)).toEqual(["un", ""]);
  });

  it("uses the XML's own dimensions whatever their unit", () => {
    const sheet = createBlankSheet(page(2100, 2970, "mm10"), []);
    expect(sheet?.image).toMatchObject({ width: 2100, height: 2970, source_kind: "sheet" });
    expect(sheet?.alignment.canRender).toBe(true);
  });

  it("falls back to the geometry extent, and to nothing when there is none", () => {
    const sheet = createBlankSheet(page(null, 0), [node("word", "a", 400)]);
    expect(sheet?.page).toMatchObject({ width: 500, height: 50 });
    expect(createBlankSheet(page(null, null), [])).toBeNull();
    expect(createBlankSheet(null, [])).toBeNull();
  });

  it("opens in OpenSeadragon without fetching an image", () => {
    const image = createBlankSheet(page(1000, 1500), [])!.image;
    expect(viewerSourceKind(image)).toBe("sheet");
    expect(viewerTileSource(image)).toMatchObject({ width: 1000, height: 1500, tileSize: 1500, maxLevel: 0 });
  });
});
