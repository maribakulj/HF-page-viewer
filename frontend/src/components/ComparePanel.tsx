import { useEffect, useMemo, useState } from "react";

import { comparePages } from "../ocrComparison";
import type { ComparisonGroup, ComparisonKind } from "../ocrComparison";
import { flattenPage } from "../pageModel";
import type { PageMark } from "../pageMarks";
import type { OverlayNode, PageDTO, PageDocumentDTO } from "../types";
import { ReviewList } from "./ReviewList";

const KINDS: { id: ComparisonKind; label: string; color: string; title: string }[] = [
  { id: "different", label: "different", color: "#dc2626", title: "The two texts differ" },
  { id: "missing", label: "missing", color: "#d97706", title: "Only in the loaded XML" },
  { id: "added", label: "added", color: "#2563eb", title: "Only in the comparison XML" },
  { id: "segmentation", label: "cut differently", color: "#9333ea", title: "Same characters, different boxes" },
];
const KIND_BY_ID = new Map(KINDS.map((kind) => [kind.id, kind]));

export type ComparisonSource = { name: string; document: PageDocumentDTO };

export function ComparePanel({ page, nodes, pageIndex, comparison, onFocus, onMarksChange }: {
  page: PageDTO;
  nodes: OverlayNode[];
  pageIndex: number;
  comparison: ComparisonSource;
  onFocus: (group: ComparisonGroup) => void;
  onMarksChange: (marks: PageMark[]) => void;
}) {
  const pages = comparison.document.pages;
  const [chosenPage, setChosenPage] = useState<{ for: number; index: number } | null>(null);
  const [hiddenKinds, setHiddenKinds] = useState<ReadonlySet<ComparisonKind>>(new Set());
  const [ignoreCaseAndPunctuation, setIgnoreCaseAndPunctuation] = useState(false);
  const [marking, setMarking] = useState(true);

  // Pages go together by rank; a manual choice holds until the loaded page changes.
  const otherIndex = Math.min(chosenPage?.for === pageIndex ? chosenPage.index : pageIndex, pages.length - 1);
  const otherPage = pages[otherIndex];
  const otherNodes = useMemo(() => otherPage ? flattenPage(otherPage) : [], [otherPage]);
  const result = useMemo(
    () => otherPage ? comparePages({ page, nodes }, { page: otherPage, nodes: otherNodes }, { ignoreCaseAndPunctuation }) : null,
    [ignoreCaseAndPunctuation, nodes, otherNodes, otherPage, page],
  );
  const shown = useMemo(() => result?.groups.filter((group) => group.kind !== "same" && !hiddenKinds.has(group.kind)) ?? [], [hiddenKinds, result]);
  const keys = useMemo(() => shown.map((group) => group.key), [shown]);
  const marks = useMemo(
    (): PageMark[] => marking ? shown.map((group) => ({ geometry: group.extent, color: KIND_BY_ID.get(group.kind)!.color })) : [],
    [marking, shown],
  );
  useEffect(() => onMarksChange(marks), [marks, onMarksChange]);
  useEffect(() => () => onMarksChange([]), [onMarksChange]);

  if (!result) return <p className="muted">The comparison XML contains no page.</p>;
  const toggleKind = (kind: ComparisonKind): void => setHiddenKinds((current) => {
    const next = new Set(current);
    if (!next.delete(kind)) next.add(kind);
    return next;
  });
  const total = result.groups.length;
  const rate = result.characterDifferenceRate;

  return (
    <div className="validation-stack">
      <div className="compare-summary">
        <strong>{rate == null ? "—" : `${(rate * 100).toFixed(rate < 0.1 ? 2 : 1)}%`}</strong>
        <p>character difference with {comparison.name}. {result.counts.same.toLocaleString()} of {total.toLocaleString()} {result.level}s are identical.</p>
      </div>
      {pages.length > 1 && <label className="field-label">Comparison page<select value={otherIndex} onChange={(event) => setChosenPage({ for: pageIndex, index: Number(event.target.value) })}>{pages.map((candidate, index) => <option key={index} value={index}>{index + 1} · {candidate.element_id}</option>)}</select></label>}
      {result.shapeMismatch && <p className="inline-error">The two pages have different proportions. Positions may not correspond, so differences may be overstated.</p>}
      {result.level === "line" && <p className="muted">Compared line by line, because at least one document has no words.</p>}
      {result.unplaced > 0 && <p className="muted">{result.unplaced.toLocaleString()} {result.level}{result.unplaced === 1 ? "" : "s"} without usable geometry left out.</p>}
      <div className="review-toggles review-toggles-kinds" role="group" aria-label="Differences shown">
        {KINDS.map((kind) => (
          <button type="button" key={kind.id} title={kind.title} aria-pressed={!hiddenKinds.has(kind.id)} onClick={() => toggleKind(kind.id)}>
            <strong style={{ color: kind.color }}>{result.counts[kind.id].toLocaleString()}</strong><span>{kind.label}</span>
          </button>
        ))}
      </div>
      <div className="review-options">
        <label><input type="checkbox" checked={marking} onChange={(event) => setMarking(event.target.checked)} />Mark on page</label>
        <label><input type="checkbox" checked={ignoreCaseAndPunctuation} onChange={(event) => setIgnoreCaseAndPunctuation(event.target.checked)} />Ignore case and punctuation</label>
      </div>
      {keys.length ? (
        <ReviewList
          key={`${pageIndex}:${otherIndex}`}
          label="differences"
          keys={keys}
          renderRow={(index) => {
            const group = shown[index];
            const kind = KIND_BY_ID.get(group.kind)!;
            return (
              <span className="compare-row">
                <span className="compare-kind" style={{ background: kind.color }} title={kind.title}>{kind.label}</span>
                {group.kind !== "added" && <span className="compare-reference">{group.referenceText || "(no text)"}</span>}
                {group.kind !== "added" && group.kind !== "missing" && <span aria-label="becomes">→</span>}
                {group.kind !== "missing" && <span className="compare-candidate">{group.candidateText || "(no text)"}</span>}
              </span>
            );
          }}
          onVisit={(index) => onFocus(shown[index])}
        />
      ) : <p className={total === result.counts.same && total ? "validation-clean" : "muted"}>{total === result.counts.same && total ? "Both documents read this page identically." : "No difference matches these filters."}</p>}
      <p className="muted validation-scope-note">Neither document is assumed to be right: the rate measures how much they disagree, not an error rate.</p>
    </div>
  );
}
