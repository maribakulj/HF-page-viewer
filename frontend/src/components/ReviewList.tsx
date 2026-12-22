import { useState } from "react";
import type { ReactNode } from "react";

import { cursorIndex, stepCursor, wrapIndex } from "../listCursor";
import type { ListCursor } from "../listCursor";

const ROWS = 50;

/** A list to work through one entry at a time. Only one page of rows is in the DOM, whatever its length. */
export function ReviewList({ label, keys, renderRow, renderDetail, onVisit }: {
  label: string;
  keys: readonly string[];
  renderRow: (index: number) => ReactNode;
  renderDetail?: (index: number) => ReactNode;
  onVisit: (index: number) => void;
}) {
  const [cursor, setCursor] = useState<ListCursor>(null);
  const [rowsStart, setRowsStart] = useState(0);
  const active = cursorIndex(keys, cursor);
  const start = Math.min(rowsStart, Math.floor(Math.max(0, keys.length - 1) / ROWS) * ROWS);
  const end = Math.min(start + ROWS, keys.length);

  const visit = (index: number): void => {
    if (!keys.length) return;
    const target = wrapIndex(index, keys.length);
    setCursor({ key: keys[target], index: target });
    setRowsStart(Math.floor(target / ROWS) * ROWS);
    onVisit(target);
  };

  return (
    <div className="review-list" role="group" aria-label={label}>
      <div className="review-nav">
        <button type="button" disabled={!keys.length} onClick={() => visit(stepCursor(keys, cursor, -1))} aria-label={`Previous in ${label}`}>↑</button>
        <button type="button" disabled={!keys.length} onClick={() => visit(stepCursor(keys, cursor, 1))} aria-label={`Next in ${label}`}>↓</button>
        <span aria-live="polite">{active == null ? `${keys.length.toLocaleString()} to review` : `${(active + 1).toLocaleString()} of ${keys.length.toLocaleString()}`}</span>
      </div>
      <ol className="review-rows">
        {keys.slice(start, end).map((key, offset) => {
          const index = start + offset;
          const isActive = index === active;
          return (
            <li key={key}>
              <button type="button" className={`review-row${isActive ? " is-active" : ""}`} aria-current={isActive || undefined} onClick={() => visit(index)}>{renderRow(index)}</button>
              {isActive && renderDetail?.(index)}
            </li>
          );
        })}
      </ol>
      {keys.length > ROWS && (
        <div className="review-nav">
          <button type="button" disabled={start === 0} onClick={() => setRowsStart(start - ROWS)}>Earlier</button>
          <button type="button" disabled={end >= keys.length} onClick={() => setRowsStart(start + ROWS)}>Later</button>
          <span>rows {(start + 1).toLocaleString()}–{end.toLocaleString()}</span>
        </div>
      )}
    </div>
  );
}
