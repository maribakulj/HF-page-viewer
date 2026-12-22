# Page background and blank sheet

The **Page background** control chooses what lies under the overlay:

- **Scan**: the page image, unchanged.
- **Faded**: the image under a white veil, with word boxes tinted by confidence. Use it to check alignment.
- **Blank**: white paper with the OCR text drawn inside its own boxes. Use it to spot missing or shifted lines, overlaps, empty words and uncertain readings.

Switching background keeps the current zoom and position. The mini-map is available only in **Scan**, because it shows the page image.

## Without an image

An XML file opens on a blank sheet when no image is loaded. The sheet uses the XML's own units, so `mm10`, `inch1200` and undeclared units need no pixel conversion. If the page dimensions are missing or invalid, the sheet is sized from the geometry. When an image is loaded but the XML page has no usable dimensions, only **Blank** can display the page.

The sheet exists only in the viewer: it is never passed to validation or to the QC report as an image.

## Colours

Confidence comes from `WC` (ALTO) or `TextEquiv/@conf` (PAGE): 80% and above, 50–80%, below 50%. Words without an encoded confidence look like high-confidence words. Words without text have their own colour. The thresholds are reading aids, not validation rules, and are defined in `blankSheet.ts`.

Lines that carry text but no words are drawn as a whole. The **Words** and **Lines** layer switches apply.

## Rendering

Text is stretched to the width of its box, so an unusually narrow or wide word reveals a segmentation problem. Below 5 screen pixels of height, words are drawn as solid bars.

This layer is a single passive canvas redrawn with the OpenSeadragon viewport. It can therefore show every word at Fit page, where the interactive SVG defers them. Selection, search and inspection still use the SVG overlay described in [`PERFORMANCE.md`](PERFORMANCE.md).
