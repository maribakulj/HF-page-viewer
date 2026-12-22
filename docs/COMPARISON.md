# Comparing two OCR results

Load a second ALTO or PAGE XML file of the same page under **Comparison XML**, then open the **Compare** tab. The two files may use different formats, units and element identifiers. Everything stays in the browser.

The document loaded under **OCR/layout XML** is the reference of the display: its overlays, its text and its edits. Neither document is assumed to be right.

## What is reported

| Kind | Meaning |
|---|---|
| different | the texts differ |
| missing | only in the loaded XML |
| added | only in the comparison XML |
| cut differently | same characters, divided into boxes differently |

Identical words are counted but not listed. Each kind can be hidden, its places are marked on the page, and previous/next moves the view to each one, including places that have no element in the loaded XML.

**Character difference** is the number of inserted, deleted or replaced characters divided by the number of characters of the loaded XML. It ignores spaces and can exceed 100%. It measures disagreement. It is a character error rate only if the loaded XML is a verified transcription.

**Ignore case and punctuation** changes the comparison, not the displayed text. Accents always count.

## How boxes are matched

1. Words are compared when both pages have words, lines otherwise.
2. The comparison page is scaled to the size of the loaded page. A warning appears when their proportions differ by more than 0.5%, because positions may then not correspond.
3. Two boxes are linked when their shared area is at least half of the smaller box. Polygons are matched by their envelope.
4. Linked boxes with identical text are paired one to one, closest overlap first, so that one loose box does not swallow neighbours that were read correctly.
5. The boxes left are grouped with everything they are linked to, and the texts of each group are compared.

Reading order plays no part in the matching, so two engines that order columns differently can still be compared. Differences in reading order are not reported.

## Limits

- A box shifted by more than half its size appears as one missing and one added element, even when the text is the same.
- On a strongly skewed page, envelopes of neighbouring lines overlap and groups may be too large.
- Elements without usable geometry are left out and counted.
- Pages are paired by rank. Another page of the comparison file can be chosen.
- The matching was tuned on synthetic pages.
