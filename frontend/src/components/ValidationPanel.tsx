import { useEffect, useMemo, useState } from "react";

import { filterFindings, findingKeys, groupFindings, SEVERITIES } from "../findingTriage";
import type { FindingGroup } from "../findingTriage";
import type { PageMark } from "../pageMarks";
import type { OverlayNode } from "../types";
import type { ValidationFinding, ValidationReport, ValidationSeverity } from "../validation";
import type { BrowserXsdValidation } from "../xsdValidationProtocol";
import { ReviewList } from "./ReviewList";

const SEVERITY_COLORS: Record<ValidationSeverity, string> = { error: "#dc2626", warning: "#d97706", info: "#2563eb" };
const SEVERITY_COUNTS = { error: "errors", warning: "warnings", info: "info" } as const;

function downloadValidationReport(report: ValidationReport): void {
  const blob = new Blob([`${JSON.stringify(report, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = `hf-page-viewer-validation-${report.source_format}-${report.source_version ?? "unknown"}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function FindingDetail({ finding }: { finding: ValidationFinding }) {
  return (
    <div className={`validation-finding validation-${finding.severity}`}>
      <p>{finding.message}</p>
      <dl className="compact-dl validation-location">
        <div><dt>Page</dt><dd>{finding.target.page_index == null ? "—" : finding.target.page_index + 1}</dd></div>
        <div><dt>Element</dt><dd>{finding.target.element_id ?? "—"}</dd></div>
        <div><dt>Source</dt><dd>{finding.target.source_path ?? "—"}</dd></div>
      </dl>
      {!finding.target.node_key && <p className="muted">This finding has no element to show on the page.</p>}
      {finding.remediation && <p className="validation-remediation">{finding.remediation}</p>}
      <div className="validation-actions"><details><summary>Evidence</summary><pre>{JSON.stringify(finding.evidence, null, 2)}</pre></details></div>
    </div>
  );
}

function FindingGroupSection({ group, open, onToggle, onSelect }: {
  group: FindingGroup;
  open: boolean;
  onToggle: () => void;
  onSelect: (finding: ValidationFinding) => void;
}) {
  const keys = useMemo(() => open ? findingKeys(group.findings) : [], [group.findings, open]);
  return (
    <section className="finding-group">
      <button type="button" className="finding-group-heading" aria-expanded={open} onClick={onToggle}>
        <span className={`severity-chip severity-${group.severity}`}>{group.severity}</span>
        <strong>{group.rule_id}</strong>
        <span>{group.findings.length.toLocaleString()}</span>
      </button>
      {open && (
        <ReviewList
          label={group.rule_id}
          keys={keys}
          renderRow={(index) => <><strong>{group.findings[index].target.element_id ?? "document"}</strong> {group.findings[index].message}</>}
          renderDetail={(index) => <FindingDetail finding={group.findings[index]} />}
          onVisit={(index) => onSelect(group.findings[index])}
        />
      )}
    </section>
  );
}

function XsdStatusCard({ validation }: { validation: BrowserXsdValidation }) {
  if (validation.status === "idle") return null;
  if (validation.status === "validating") {
    return <div className="xsd-status xsd-validating"><strong>XSD · {validation.schemaLabel}</strong><p>Validating in a browser Worker…</p></div>;
  }
  if (validation.status === "unsupported") {
    return <div className="xsd-status xsd-unsupported"><strong>XSD not pinned for this version</strong><p>{validation.reason}</p></div>;
  }
  if (validation.status === "valid") {
    return <div className="xsd-status xsd-valid"><strong>XSD valid · {validation.schemaLabel}</strong><p>Normative schema validation completed locally with libxml2-wasm.</p></div>;
  }
  if (validation.status === "invalid") {
    return <div className="xsd-status xsd-invalid"><strong>XSD invalid · {validation.schemaLabel}</strong><p>{validation.diagnostics.length} schema diagnostic{validation.diagnostics.length === 1 ? "" : "s"}, listed below as XML.SCHEMA_INVALID.</p></div>;
  }
  return <div className="xsd-status xsd-error"><strong>XSD validator error · {validation.schemaLabel}</strong><p>{validation.stage}: {validation.message}</p></div>;
}

export function ValidationPanel({ report, xsdValidation, nodes, pageIndex, onSelect, onMarksChange }: {
  report: ValidationReport;
  xsdValidation: BrowserXsdValidation;
  nodes: OverlayNode[];
  pageIndex: number;
  onSelect: (finding: ValidationFinding) => void;
  onMarksChange: (marks: PageMark[]) => void;
}) {
  const [hiddenSeverities, setHiddenSeverities] = useState<ReadonlySet<ValidationSeverity>>(new Set());
  const [query, setQuery] = useState("");
  const [currentPageOnly, setCurrentPageOnly] = useState(false);
  const [marking, setMarking] = useState(true);
  const [openRule, setOpenRule] = useState<string | null>(null);

  const filtered = useMemo(
    () => filterFindings(report.findings, { hiddenSeverities, query, pageIndex: currentPageOnly ? pageIndex : null }),
    [currentPageOnly, hiddenSeverities, pageIndex, query, report.findings],
  );
  const groups = useMemo(() => groupFindings(filtered), [filtered]);
  const openGroup = groups.find((group) => group.rule_id === openRule) ?? null;

  const marks = useMemo((): PageMark[] => {
    if (!marking) return [];
    const geometries = new Map(nodes.map((node) => [node.key, node.geometry]));
    return (openGroup?.findings ?? filtered).flatMap(({ severity, target }) => {
      const geometry = target.page_index === pageIndex && target.node_key ? geometries.get(target.node_key) : null;
      return geometry ? [{ geometry, color: SEVERITY_COLORS[severity] }] : [];
    });
  }, [filtered, marking, nodes, openGroup, pageIndex]);
  useEffect(() => onMarksChange(marks), [marks, onMarksChange]);
  useEffect(() => () => onMarksChange([]), [onMarksChange]);

  const toggleSeverity = (severity: ValidationSeverity): void => setHiddenSeverities((current) => {
    const next = new Set(current);
    if (!next.delete(severity)) next.add(severity);
    return next;
  });

  return (
    <div className="validation-stack">
      <div className="validation-toolbar">
        <div><strong>Validator {report.validator_version}</strong><p>{report.summary.total.toLocaleString()} finding{report.summary.total === 1 ? "" : "s"}{filtered.length === report.summary.total ? "" : `, ${filtered.length.toLocaleString()} shown`}</p></div>
        <button type="button" onClick={() => downloadValidationReport(report)}>Export JSON</button>
      </div>
      <XsdStatusCard validation={xsdValidation} />
      <div className="review-toggles" role="group" aria-label="Severities shown">
        {SEVERITIES.map((severity) => (
          <button type="button" key={severity} aria-pressed={!hiddenSeverities.has(severity)} onClick={() => toggleSeverity(severity)}>
            <strong>{report.summary[SEVERITY_COUNTS[severity]].toLocaleString()}</strong><span>{SEVERITY_COUNTS[severity]}</span>
          </button>
        ))}
      </div>
      <input type="search" className="review-filter" value={query} placeholder="Filter by rule, element or message" aria-label="Filter findings" onChange={(event) => setQuery(event.target.value)} />
      <div className="review-options">
        <label><input type="checkbox" checked={marking} onChange={(event) => setMarking(event.target.checked)} />Mark on page</label>
        {report.page_count > 1 && <label><input type="checkbox" checked={currentPageOnly} onChange={(event) => setCurrentPageOnly(event.target.checked)} />Current page only</label>}
      </div>
      {groups.map((group) => (
        <FindingGroupSection
          key={group.rule_id}
          group={group}
          open={group.rule_id === openRule}
          onToggle={() => setOpenRule((current) => current === group.rule_id ? null : group.rule_id)}
          onSelect={onSelect}
        />
      ))}
      {!groups.length && (report.findings.length
        ? <p className="muted">No finding matches these filters.</p>
        : <p className="validation-clean">No findings from the implemented rules.</p>)}
      <p className="muted validation-scope-note">Semantic rules run for every parsed document. Normative XSD currently runs only for the explicitly pinned ALTO 4.4 and PAGE XML 2019-07-15 schemas.</p>
    </div>
  );
}
