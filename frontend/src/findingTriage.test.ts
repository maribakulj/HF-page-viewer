import { describe, expect, it } from "vitest";

import { filterFindings, findingKeys, groupFindings } from "./findingTriage";
import type { ValidationFinding, ValidationSeverity } from "./validation";

const finding = (rule_id: string, severity: ValidationSeverity, page_index: number | null, element_id: string): ValidationFinding => ({
  rule_id, severity, message: `${element_id} is wrong`, evidence: {}, remediation: null,
  target: { page_index, element_id, node_key: `word:${element_id}`, source_path: null },
});
const findings = [
  finding("INFO", "info", 0, "w1"), finding("INFO", "info", 1, "w2"), finding("INFO", "info", 1, "w3"),
  finding("WARN", "warning", 0, "w1"), finding("ERR", "error", null, "doc"),
];
const everything = { hiddenSeverities: new Set<ValidationSeverity>(), query: "", pageIndex: null };

describe("finding triage", () => {
  it("groups by rule, most severe first, then most frequent", () => {
    expect(groupFindings([...findings, finding("RARE", "info", 0, "w9")]).map((group) => [group.rule_id, group.findings.length]))
      .toEqual([["ERR", 1], ["WARN", 1], ["INFO", 3], ["RARE", 1]]);
  });

  it("filters by severity, page and text", () => {
    expect(filterFindings(findings, everything)).toHaveLength(5);
    expect(filterFindings(findings, { ...everything, hiddenSeverities: new Set(["info"]) })).toHaveLength(2);
    expect(filterFindings(findings, { ...everything, pageIndex: 0 }).map((item) => item.target.element_id)).toEqual(["w1", "w1", "doc"]);
    expect(filterFindings(findings, { ...everything, query: " W2 " })).toHaveLength(1);
  });

  it("gives repeated findings distinct keys", () => {
    const keys = findingKeys([findings[0], findings[0], findings[3]]);
    expect(new Set(keys).size).toBe(3);
  });
});
