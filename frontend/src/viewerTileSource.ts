import type { ImageInfo } from "./types";

export type BlankTileSource = {
  width: number;
  height: number;
  tileSize: number;
  minLevel: 0;
  maxLevel: 0;
  getTileUrl: () => string;
};

export type ViewerTileSource = string | { type: "image"; url: string } | BlankTileSource;

const WHITE_PIXEL = "data:image/gif;base64,R0lGODdhAQABAIAAAP///////ywAAAAAAQABAAACAkQBADs=";

export type ViewerSourceKind = "iiif_tiles" | "raster" | "sheet";

export function viewerTileSource(image: ImageInfo): ViewerTileSource {
  if (image.source_kind === "sheet") {
    // One white tile gives OpenSeadragon the page extent without rasterising a page-sized image.
    return {
      width: image.width,
      height: image.height,
      tileSize: Math.max(image.width, image.height),
      minLevel: 0,
      maxLevel: 0,
      getTileUrl: () => WHITE_PIXEL,
    };
  }
  return image.tile_source_url?.trim() || { type: "image", url: image.url };
}

export function viewerSourceKind(image: ImageInfo): ViewerSourceKind {
  if (image.source_kind === "sheet") return "sheet";
  return image.tile_source_url?.trim() ? "iiif_tiles" : "raster";
}

export function viewerOpenFailureCode(image: ImageInfo): "IIIF.TILE_SOURCE_OPEN_FAILED" | "VIEWER.IMAGE_OPEN_FAILED" {
  return viewerSourceKind(image) === "iiif_tiles"
    ? "IIIF.TILE_SOURCE_OPEN_FAILED"
    : "VIEWER.IMAGE_OPEN_FAILED";
}

export function viewerTileFailureCode(image: ImageInfo): "IIIF.TILE_LOAD_FAILED" | "VIEWER.IMAGE_TILE_LOAD_FAILED" {
  return viewerSourceKind(image) === "iiif_tiles"
    ? "IIIF.TILE_LOAD_FAILED"
    : "VIEWER.IMAGE_TILE_LOAD_FAILED";
}
