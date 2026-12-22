import type { ValidationFinding, ValidationSeverity } from "./validation";

export type FindingFilter = {
  hiddenSeverities: ReadonlySet<ValidationSeverity>;
  query: string;
  pageIndex: number | null;
};

export type FindingGroup = { rule_id: string; severity: ValidationSeverity; findings: ValidationFinding[] };

export const SEVERITIES: ValidationSeverity[] = ["error", "warning", "info"];

export function filterFindings(findings: ValidationFinding[], filter: FindingFilter): ValidationFinding[] {
  const query = filter.query.trim().toLocaleLowerCase();
  return findings.filter((finding) => (
    !filter.hiddenSeverities.has(finding.severity)
    // Document-level findings have no page and stay visible whatever the page.
    && (filter.pageIndex == null || finding.target.page_index == null || finding.target.page_index === filter.pageIndex)
    && (!query || [finding.rule_id, finding.message, finding.target.element_id].some((value) => value?.toLocaleLowerCase().includes(query)))
  ));
}

/** One group per rule, most severe first, then most frequent. */
export function groupFindings(findings: ValidationFinding[]): FindingGroup[] {
  const groups = new Map<string, FindingGroup>();
  for (const finding of findings) {
    const group = groups.get(finding.rule_id);
    if (!group) {
      groups.set(finding.rule_id, { rule_id: finding.rule_id, severity: finding.severity, findings: [finding] });
      continue;
    }
    group.findings.push(finding);
    if (SEVERITIES.indexOf(finding.severity) < SEVERITIES.indexOf(group.severity)) group.severity = finding.severity;
  }
  return [...groups.values()].sort((left, right) => (
    SEVERITIES.indexOf(left.severity) - SEVERITIES.indexOf(right.severity)
    || right.findings.length - left.findings.length
    || left.rule_id.localeCompare(right.rule_id)
  ));
}

/** Stable across re-validation, so that a review keeps its place while the document is being corrected. */
export function findingKeys(findings: ValidationFinding[]): string[] {
  const seen = new Map<string, number>();
  return findings.map((finding) => {
    const base = `${finding.rule_id}|${finding.target.source_path ?? finding.target.element_id ?? ""}|${finding.message}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count ? `${base}|${count}` : base;
  });
}
