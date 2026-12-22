import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import OpenSeadragon from "openseadragon";

import { drawSheet, sheetItems } from "../blankSheet";
import type { PageBackground } from "../blankSheet";
import { drawMarks } from "../pageMarks";
import type { PageMark } from "../pageMarks";
import { flattenReadingOrderRefs, geometryCenter } from "../pageModel";
import type { AlignmentStatus } from "../pageModel";
import {
  boundsIntersect,
  geometryIntersectsWindow,
  overscannedWindow,
  renderLodForRelativeZoom,
  shouldRenderNode,
} from "../renderPolicy";
import type { RenderLod, RenderWindow } from "../renderPolicy";
import type { GeometryDTO, ImageInfo, LayerState, OverlayNode, PageDTO } from "../types";
import { useOverlayInspection } from "../useOverlayInspection";
import "../inspection.css";
import "../blankSheet.css";
import { focusImageRectForNode } from "../viewerFocus";
import {
  viewerOpenFailureCode,
  viewerSourceKind,
  viewerTileFailureCode,
  viewerTileSource,
} from "../viewerTileSource";

const INTERACTIVE_SVG_BUDGET = 6000;

type RenderViewState = {
  lod: RenderLod;
  relativeZoom: number | null;
  window: RenderWindow | null;
};

type ReadingOrderEntry = {
  reference: string;
  center: { x: number; y: number };
};

type ViewerLoadDiagnostic = {
  code: string;
  message: string;
  source: string | null;
};

/** A new object asks the viewer to move once, even to the element it already shows. */
export type FocusRequest = { key: string | null; area?: GeometryDTO };

const NO_MARKS: PageMark[] = [];

const DEFAULT_RENDER_VIEW: RenderViewState = {
  lod: "overview",
  relativeZoom: null,
  window: null,
};

function nodeTitle(node: OverlayNode): string {
  const text = node.text ? ` · ${node.text}` : "";
  const confidence = node.confidence == null ? "" : ` · ${(node.confidence * 100).toFixed(1)}%`;
  return `${node.kind} ${node.elementId}${text}${confidence}`;
}

function renderWindowEqual(left: RenderWindow | null, right: RenderWindow | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return Math.abs(left.minX - right.minX) < 0.5
    && Math.abs(left.minY - right.minY) < 0.5
    && Math.abs(left.maxX - right.maxX) < 0.5
    && Math.abs(left.maxY - right.maxY) < 0.5;
}

function renderViewEqual(left: RenderViewState, right: RenderViewState): boolean {
  return left.lod === right.lod
    && (left.relativeZoom == null || right.relativeZoom == null
      ? left.relativeZoom === right.relativeZoom
      : Math.abs(left.relativeZoom - right.relativeZoom) < 0.005)
    && renderWindowEqual(left.window, right.window);
}

function centerInsideWindow(center: { x: number; y: number }, window: RenderWindow | null): boolean {
  return !window || (
    center.x >= window.minX
    && center.x <= window.maxX
    && center.y >= window.minY
    && center.y <= window.maxY
  );
}

function segmentIntersectsWindow(
  first: { x: number; y: number },
  second: { x: number; y: number },
  window: RenderWindow | null,
): boolean {
  if (!window) return true;
  return boundsIntersect({
    minX: Math.min(first.x, second.x),
    minY: Math.min(first.y, second.y),
    maxX: Math.max(first.x, second.x),
    maxY: Math.max(first.y, second.y),
  }, window);
}

function GeometryShape({
  node,
  selected,
  searchMatch,
  searchActive,
  inspectHovered,
  inspectTarget,
  onSelect,
}: {
  node: OverlayNode;
  selected: boolean;
  searchMatch: boolean;
  searchActive: boolean;
  inspectHovered: boolean;
  inspectTarget: boolean;
  onSelect: (key: string) => void;
}) {
  const geometry = node.geometry;
  if (!geometry) return null;

  const classes = [
    "overlay-node",
    `overlay-${node.kind}`,
    selected ? "is-selected" : "",
    searchMatch ? "is-search-match" : "",
    searchActive ? "is-search-active" : "",
    inspectHovered ? "is-inspect-hover" : "",
    inspectTarget ? "is-inspect-target" : "",
  ].filter(Boolean).join(" ");

  const common = {
    className: classes,
    tabIndex: 0,
    role: "button",
    "aria-label": nodeTitle(node),
    onClick: () => onSelect(node.key),
    onKeyDown: (event: React.KeyboardEvent<SVGElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onSelect(node.key);
      }
    },
  };

  if (geometry.kind === "bbox") {
    return (
      <rect
        {...common}
        x={geometry.x}
        y={geometry.y}
        width={geometry.width}
        height={geometry.height}
        vectorEffect="non-scaling-stroke"
      />
    );
  }

  return (
    <polygon
      {...common}
      points={geometry.points.map((point) => `${point.x},${point.y}`).join(" ")}
      vectorEffect="non-scaling-stroke"
    />
  );
}

export function PageViewer({
  image,
  page,
  nodes,
  layers,
  selectedKey,
  highlightedKeys,
  searchActiveKey = null,
  focus,
  alignment,
  background = "scan",
  marks = NO_MARKS,
  interactiveBudget = INTERACTIVE_SVG_BUDGET,
  renderPolicy = "adaptive",
  onViewerOpen,
  onSelect,
}: {
  image: ImageInfo;
  page: PageDTO | null;
  nodes: OverlayNode[];
  layers: LayerState;
  selectedKey: string | null;
  highlightedKeys: ReadonlySet<string>;
  searchActiveKey?: string | null;
  focus: FocusRequest | null;
  alignment: AlignmentStatus;
  background?: PageBackground;
  marks?: PageMark[];
  interactiveBudget?: number;
  renderPolicy?: "adaptive" | "all";
  onViewerOpen?: () => void;
  onSelect: (key: string) => void;
}) {
  const osdElementRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<SVGSVGElement | null>(null);
  const sheetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const marksCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawCanvasesRef = useRef<(viewer: OpenSeadragon.Viewer) => void>(() => undefined);
  const viewerRef = useRef<OpenSeadragon.Viewer | null>(null);
  const syncOverlayRef = useRef<() => void>(() => undefined);
  const focusTargetRef = useRef<() => void>(() => undefined);
  const focusPendingRef = useRef(false);
  const focusKey = focus?.key ?? null;
  const updateRenderViewRef = useRef<() => void>(() => undefined);
  const pageRef = useRef<PageDTO | null>(page);
  const alignmentRef = useRef(alignment);
  const onViewerOpenRef = useRef(onViewerOpen);
  const [renderView, setRenderView] = useState<RenderViewState>(DEFAULT_RENDER_VIEW);
  const [viewerDiagnostic, setViewerDiagnostic] = useState<ViewerLoadDiagnostic | null>(null);
  const [inspectMode, setInspectMode] = useState(false);
  pageRef.current = page;
  alignmentRef.current = alignment;
  onViewerOpenRef.current = onViewerOpen;

  useEffect(() => {
    const element = osdElementRef.current;
    if (!element) return;

    setViewerDiagnostic(null);
    const viewer = OpenSeadragon({
      element,
      tileSources: viewerTileSource(image),
      showNavigationControl: false,
      showNavigator: viewerSourceKind(image) !== "sheet",
      animationTime: 0.35,
      blendTime: 0.05,
      maxZoomPixelRatio: 8,
      gestureSettingsMouse: { clickToZoom: false },
      gestureSettingsTouch: { pinchToZoom: true },
    });
    viewerRef.current = viewer;

    const syncOverlay = () => {
      const overlay = overlayRef.current;
      const item = viewer.world.getItemAt(0);
      if (!overlay || !item) return;

      const topLeft = item.imageToViewerElementCoordinates(new OpenSeadragon.Point(0, 0));
      const bottomRight = item.imageToViewerElementCoordinates(
        new OpenSeadragon.Point(image.width, image.height),
      );
      overlay.style.left = `${topLeft.x}px`;
      overlay.style.top = `${topLeft.y}px`;
      overlay.style.width = `${bottomRight.x - topLeft.x}px`;
      overlay.style.height = `${bottomRight.y - topLeft.y}px`;
      drawCanvasesRef.current(viewer);
    };
    syncOverlayRef.current = syncOverlay;

    const updateRenderView = () => {
      const currentPage = pageRef.current;
      const currentAlignment = alignmentRef.current;
      const item = viewer.world.getItemAt(0);
      if (!item || !currentPage || !currentAlignment.canRender || !currentPage.width || !currentPage.height) {
        setRenderView((current) => renderViewEqual(current, DEFAULT_RENDER_VIEW) ? current : DEFAULT_RENDER_VIEW);
        return;
      }

      const viewportBounds = viewer.viewport.getBounds(true);
      const imageBounds = item.viewportToImageRectangle(
        viewportBounds.x,
        viewportBounds.y,
        viewportBounds.width,
        viewportBounds.height,
        true,
      );
      const homeZoom = viewer.viewport.getHomeZoom();
      const currentZoom = viewer.viewport.getZoom(true);
      const relativeZoom = homeZoom > 0 ? currentZoom / homeZoom : 1;
      const next: RenderViewState = {
        lod: renderLodForRelativeZoom(relativeZoom),
        relativeZoom,
        window: overscannedWindow({
          x: imageBounds.x,
          y: imageBounds.y,
          width: imageBounds.width,
          height: imageBounds.height,
          scaleX: currentPage.width / image.width,
          scaleY: currentPage.height / image.height,
          pageWidth: currentPage.width,
          pageHeight: currentPage.height,
        }),
      };
      setRenderView((current) => renderViewEqual(current, next) ? current : next);
    };
    updateRenderViewRef.current = updateRenderView;

    const onOpen = () => {
      setViewerDiagnostic(null);
      syncOverlay();
      updateRenderView();
      focusTargetRef.current();
      onViewerOpenRef.current?.();
    };
    const onAnimationFinish = () => {
      syncOverlay();
      updateRenderView();
    };
    const onResize = () => {
      syncOverlay();
      updateRenderView();
    };
    const onOpenFailed = (event: unknown) => {
      const failure = event as { message?: string; source?: string };
      setViewerDiagnostic({
        code: viewerOpenFailureCode(image),
        message: failure.message || `OpenSeadragon could not open the ${viewerSourceKind(image) === "iiif_tiles" ? "IIIF tile source" : "image source"}.`,
        source: failure.source ?? image.tile_source_url ?? image.url,
      });
    };
    const onTileLoadFailed = (event: unknown) => {
      const failure = event as { message?: string; maxReached?: boolean; tile?: { url?: string } };
      if (failure.maxReached === false) return;
      setViewerDiagnostic({
        code: viewerTileFailureCode(image),
        message: failure.message || "OpenSeadragon exhausted retries for an image tile.",
        source: failure.tile?.url ?? image.tile_source_url ?? image.url,
      });
    };
    viewer.addHandler("open", onOpen);
    viewer.addHandler("open-failed", onOpenFailed);
    viewer.addHandler("tile-load-failed", onTileLoadFailed);
    viewer.addHandler("animation", syncOverlay);
    viewer.addHandler("animation-finish", onAnimationFinish);
    viewer.addHandler("resize", onResize);

    return () => {
      syncOverlayRef.current = () => undefined;
      focusTargetRef.current = () => undefined;
      updateRenderViewRef.current = () => undefined;
      viewerRef.current = null;
      viewer.destroy();
    };
  }, [image.height, image.source_kind, image.tile_source_url, image.url, image.width]);

  useEffect(() => {
    if (!page || !alignment.canRender) return;
    const frame = requestAnimationFrame(() => {
      syncOverlayRef.current();
      updateRenderViewRef.current();
    });
    return () => cancelAnimationFrame(frame);
  }, [alignment.canRender, page]);

  /** Returns false while the viewer is not ready to move. */
  const focusNode = useCallback((key: string | null, area?: GeometryDTO): boolean => {
    const viewer = viewerRef.current;
    const item = viewer?.world.getItemAt(0);
    if (!page || !alignment.canRender || !viewer || !item) return false;
    const node = area ? { geometry: area } : nodes.find((candidate) => candidate.key === key) ?? null;
    const imageRect = focusImageRectForNode(node, page, image.width, image.height);
    if (!imageRect) return true;

    const viewportBounds = item.imageToViewportRectangle(
      imageRect.x,
      imageRect.y,
      imageRect.width,
      imageRect.height,
    );
    viewer.viewport.fitBoundsWithConstraints(viewportBounds, false);
    return true;
  }, [alignment.canRender, image.height, image.width, nodes, page]);

  useEffect(() => { focusPendingRef.current = focus !== null; }, [focus]);
  useEffect(() => {
    const applyFocus = () => { if (focusNode(focusKey, focus?.area)) focusPendingRef.current = false; };
    focusTargetRef.current = applyFocus;
    // Edits also rebuild the nodes: move only for a request that has not been served yet.
    const frame = requestAnimationFrame(() => { if (focusPendingRef.current) applyFocus(); });
    return () => cancelAnimationFrame(frame);
  }, [focus, focusKey, focusNode]);

  const safeInteractiveBudget = Math.max(1, Math.floor(interactiveBudget));
  const effectiveLod: RenderLod = renderPolicy === "all" ? "glyphs" : renderView.lod;
  const effectiveWindow = renderPolicy === "all" ? null : renderView.window;
  const visibleNodes = useMemo(
    () => nodes.filter((node) => shouldRenderNode({
      node,
      layers,
      lod: effectiveLod,
      window: effectiveWindow,
      forced: highlightedKeys.has(node.key) || node.key === searchActiveKey || node.key === focusKey || node.key === selectedKey,
    })),
    [effectiveLod, effectiveWindow, focusKey, highlightedKeys, layers, nodes, searchActiveKey, selectedKey],
  );
  const renderedNodes = useMemo(() => {
    if (visibleNodes.length <= safeInteractiveBudget) return visibleNodes;
    const result: OverlayNode[] = [];
    const used = new Set<string>();
    const add = (node: OverlayNode | undefined): void => {
      if (!node || used.has(node.key) || result.length >= safeInteractiveBudget) return;
      used.add(node.key);
      result.push(node);
    };

    add(visibleNodes.find((node) => node.key === searchActiveKey));
    add(visibleNodes.find((node) => node.key === focusKey));
    add(visibleNodes.find((node) => node.key === selectedKey));
    for (const node of visibleNodes) {
      if (highlightedKeys.has(node.key)) add(node);
      if (result.length >= safeInteractiveBudget) break;
    }
    for (const node of visibleNodes) {
      add(node);
      if (result.length >= safeInteractiveBudget) break;
    }
    return result;
  }, [focusKey, highlightedKeys, safeInteractiveBudget, searchActiveKey, selectedKey, visibleNodes]);
  const budgetExceeded = visibleNodes.length > renderedNodes.length;

  const renderedBaselines = useMemo(() => {
    if (!layers.baselines) return [];
    return nodes
      .filter((node) => (
        node.kind === "line"
        && node.baseline
        && (!node.geometry || geometryIntersectsWindow(node.geometry, effectiveWindow))
      ))
      .slice(0, safeInteractiveBudget);
  }, [effectiveWindow, layers.baselines, nodes, safeInteractiveBudget]);

  const nodeById = useMemo(() => {
    const map = new Map<string, OverlayNode>();
    for (const node of nodes) {
      if (!map.has(node.elementId)) map.set(node.elementId, node);
    }
    return map;
  }, [nodes]);

  const readingOrder = useMemo((): ReadingOrderEntry[] => {
    if (!page || !layers.readingOrder) return [];
    return flattenReadingOrderRefs(page.reading_order)
      .map((reference) => {
        const node = nodeById.get(reference);
        const center = geometryCenter(node?.geometry ?? null);
        return center ? { reference, center } : null;
      })
      .filter((entry): entry is ReadingOrderEntry => entry !== null);
  }, [layers.readingOrder, nodeById, page]);

  const visibleReadingOrderLabels = useMemo(
    () => readingOrder.filter((entry) => centerInsideWindow(entry.center, effectiveWindow)),
    [effectiveWindow, readingOrder],
  );

  const visibleReadingOrderSegments = useMemo(
    () => readingOrder.slice(1).map((entry, index) => ({
      previous: readingOrder[index],
      entry,
    })).filter(({ previous, entry }) => segmentIntersectsWindow(previous.center, entry.center, effectiveWindow)),
    [effectiveWindow, readingOrder],
  );

  const hasWords = useMemo(() => nodes.some((node) => node.kind === "word"), [nodes]);
  const hasGlyphs = useMemo(() => nodes.some((node) => node.kind === "glyph"), [nodes]);
  const wordsDeferred = background === "scan" && renderPolicy === "adaptive" && layers.words && hasWords && renderView.lod === "overview";
  const glyphsDeferred = renderPolicy === "adaptive" && layers.glyphs && hasGlyphs && renderView.lod !== "glyphs";

  const viewWidth = page?.width && page.width > 0 ? page.width : image.width;
  const viewHeight = page?.height && page.height > 0 ? page.height : image.height;
  const paperItems = useMemo(
    () => background === "scan" ? [] : sheetItems(nodes, layers),
    [background, layers, nodes],
  );
  const textWidths = useMemo(() => new Map<string, number>(), []);
  useEffect(() => {
    drawCanvasesRef.current = (viewer) => {
      const item = viewer.world.getItemAt(0);
      if (!item) return;
      const pixelRatio = window.devicePixelRatio || 1;
      const topLeft = item.imageToViewerElementCoordinates(new OpenSeadragon.Point(0, 0));
      const bottomRight = item.imageToViewerElementCoordinates(new OpenSeadragon.Point(image.width, image.height));
      const transform = {
        left: topLeft.x,
        top: topLeft.y,
        scaleX: (bottomRight.x - topLeft.x) / viewWidth,
        scaleY: (bottomRight.y - topLeft.y) / viewHeight,
      };
      const surface = (canvas: HTMLCanvasElement | null) => {
        const context = canvas?.getContext("2d");
        if (!canvas || !context) return null;
        const viewportWidth = canvas.clientWidth;
        const viewportHeight = canvas.clientHeight;
        const deviceWidth = Math.round(viewportWidth * pixelRatio);
        const deviceHeight = Math.round(viewportHeight * pixelRatio);
        if (canvas.width !== deviceWidth) canvas.width = deviceWidth;
        if (canvas.height !== deviceHeight) canvas.height = deviceHeight;
        return { context, viewportWidth, viewportHeight, pixelRatio, transform };
      };
      const paper = background === "scan" ? null : surface(sheetCanvasRef.current);
      if (paper && background !== "scan") drawSheet({ ...paper, background, items: paperItems, pageWidth: viewWidth, pageHeight: viewHeight, textWidths });
      const overlay = surface(marksCanvasRef.current);
      if (overlay) drawMarks({ ...overlay, marks });
    };
    if (viewerRef.current) drawCanvasesRef.current(viewerRef.current);
  }, [alignment.canRender, background, image.height, image.width, marks, paperItems, textWidths, viewHeight, viewWidth]);

  const inspection = useOverlayInspection({
    viewerRef,
    overlayRef,
    enabled: inspectMode && Boolean(page) && alignment.canRender,
    nodes,
    layers,
    width: viewWidth,
    height: viewHeight,
    imageKey: JSON.stringify([image.url, image.tile_source_url, image.width, image.height]),
    onSelect,
    onExit: () => setInspectMode(false),
  });
  // Keep the bounded renderer: only the current hit needs an extra preview
  // when its word/glyph was omitted by the LOD or SVG shape budget.
  const extraInspectionTarget = inspectMode && inspection.target
    && !renderedNodes.some((node) => node.key === inspection.target!.key)
    ? inspection.target : null;

  return (
    <section
      className={`viewer-frame${inspectMode ? " is-inspecting" : ""}`}
      aria-label="Page image and OCR layout viewer"
      data-viewer-source-kind={viewerSourceKind(image)}
      data-page-background={background}
    >
      <div ref={osdElementRef} className="osd-canvas" />
      {page && alignment.canRender && background !== "scan" && (
        <canvas ref={sheetCanvasRef} className="sheet-canvas" data-sheet-items={paperItems.length} aria-hidden="true" />
      )}
      {page && alignment.canRender && (
        <svg
          ref={overlayRef}
          className={`page-overlay${inspectMode ? " is-inspect-mode" : ""}`}
          viewBox={`0 0 ${viewWidth} ${viewHeight}`}
          preserveAspectRatio="none"
          aria-label="OCR layout overlay"
          data-render-lod={effectiveLod}
          data-render-relative-zoom={renderView.relativeZoom ?? ""}
          data-rendered-shapes={renderedNodes.length}
        >
          {renderedNodes.map((node) => (
            <GeometryShape
              key={node.key}
              node={node}
              selected={node.key === selectedKey}
              searchMatch={highlightedKeys.has(node.key)}
              searchActive={node.key === searchActiveKey}
              inspectHovered={inspectMode && inspection.hoveredKeys.has(node.key)}
              inspectTarget={inspectMode && node.key === inspection.target?.key}
              onSelect={onSelect}
            />
          ))}
          {extraInspectionTarget && (
            <GeometryShape
              key={`inspect:${extraInspectionTarget.key}`}
              node={extraInspectionTarget}
              selected={extraInspectionTarget.key === selectedKey}
              searchMatch={highlightedKeys.has(extraInspectionTarget.key)}
              searchActive={extraInspectionTarget.key === searchActiveKey}
              inspectHovered
              inspectTarget
              onSelect={onSelect}
            />
          )}
          {renderedBaselines.map((node) => (
            <polyline
              key={`${node.key}:baseline`}
              className="overlay-baseline"
              points={node.baseline!.points.map((point) => `${point.x},${point.y}`).join(" ")}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {layers.readingOrder && visibleReadingOrderSegments.map(({ previous, entry }) => (
            <line
              key={`ro-line:${previous.reference}:${entry.reference}`}
              className="overlay-reading-order"
              x1={previous.center.x}
              y1={previous.center.y}
              x2={entry.center.x}
              y2={entry.center.y}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {layers.readingOrder && visibleReadingOrderLabels.map((entry) => {
            const index = readingOrder.indexOf(entry);
            return (
              <g key={`ro-label:${entry.reference}`} className="reading-order-label">
                <circle cx={entry.center.x} cy={entry.center.y} r={8} vectorEffect="non-scaling-stroke" />
                <text x={entry.center.x} y={entry.center.y} dominantBaseline="middle" textAnchor="middle">
                  {index + 1}
                </text>
              </g>
            );
          })}
        </svg>
      )}

      {page && alignment.canRender && marks.length > 0 && (
        <canvas ref={marksCanvasRef} className="marks-canvas" data-marks={marks.length} aria-hidden="true" />
      )}

      <div className="viewer-controls" aria-label="Viewer controls">
        <button type="button" onClick={() => viewerRef.current?.viewport.zoomBy(1.4)} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => viewerRef.current?.viewport.zoomBy(1 / 1.4)} aria-label="Zoom out">
          −
        </button>
        <button type="button" onClick={() => viewerRef.current?.viewport.goHome()} aria-label="Fit page">
          Fit
        </button>
        <button type="button" disabled={!selectedKey} onClick={() => focusNode(selectedKey)} aria-label="Locate selected element">
          Locate
        </button>
        <button
          type="button"
          className={inspectMode ? "is-active" : ""}
          aria-pressed={inspectMode}
          disabled={!page || !alignment.canRender}
          onClick={() => setInspectMode((current) => !current)}
          aria-label="Toggle overlap inspection mode"
          title="Hover to inspect; click repeatedly at the same point to cycle overlaps; Escape to exit"
        >
          Inspect
        </button>
      </div>
      {inspectMode && (
        <div className="inspection-status" aria-label="Inspection target">
          {inspection.target ? (
            <><strong>{inspection.target.kind} {inspection.target.elementId}</strong> · {inspection.index + 1}/{inspection.count} · Click again here for the next overlap.</>
          ) : "Inspect: hover to tint; click to select; repeat at the same point to cycle. Escape exits."}
        </div>
      )}

      {(wordsDeferred || glyphsDeferred) && (
        <div className="viewer-banner viewer-banner-detail">
          Adaptive detail: {wordsDeferred ? "zoom in to show word boxes" : "zoom closer to show glyph boxes"}.
        </div>
      )}
      {viewerDiagnostic ? (
        <div className="viewer-banner viewer-banner-warning" role="status">
          <strong>{viewerDiagnostic.code}</strong> · {viewerDiagnostic.message}
        </div>
      ) : budgetExceeded ? (
        <div className="viewer-banner viewer-banner-warning">
          Dense view: showing {renderedNodes.length.toLocaleString()} of {visibleNodes.length.toLocaleString()} eligible interactive shapes. Search matches and the active selection are prioritized.
        </div>
      ) : null}
      {!alignment.canRender && <div className="viewer-banner viewer-banner-warning">{alignment.message}</div>}
    </section>
  );
}
