import { summarizeFindings } from "./validation";
import type { ValidationFinding, ValidationReport, ValidationTarget } from "./validation";
import type { PageDocumentDTO, RegionDTO, SourceRefDTO } from "./types";
import type { BrowserXsdValidation } from "./xsdValidationProtocol";

export const COMBINED_VALIDATOR_VERSION = "0.4.0";

export type SchemaValidationExport = {
  status: Exclude<BrowserXsdValidation["status"], "idle" | "validating"> | "pending";
  schema_id: string | null;
  schema_label: string | null;
  reason?: string;
  stage?: string;
  diagnostic_count: number;
};

export type CombinedValidationReport = ValidationReport & {
  schema_validation: SchemaValidationExport;
};

/** Every element the viewer can select, by source path. */
function selectableTargets(document: PageDocumentDTO): Map<string, ValidationTarget> {
  const targets = new Map<string, ValidationTarget>();
  document.pages.forEach((page, page_index) => {
    const add = (kind: string | null, element: { element_id: string; source_ref: SourceRefDTO | null }): void => {
      const path = element.source_ref?.path;
      if (path) targets.set(path, { page_index, element_id: element.element_id, node_key: kind && `${kind}:${path}`, source_path: path });
    };
    const visit = (region: RegionDTO): void => {
      add("region", region);
      for (const line of region.lines) {
        add("line", line);
        for (const word of line.words) {
          add("word", word);
          word.glyphs.forEach((glyph) => add("glyph", glyph));
        }
      }
      region.regions.forEach(visit);
    };
    add(null, page);
    page.regions.forEach(visit);
  });
  return targets;
}

/** The faulty element, or its closest ancestor known to the viewer (an SP leads to its line). */
function schemaTarget(targets: Map<string, ValidationTarget>, path: string | null, xpath: string | null): ValidationTarget {
  for (let current = path ?? ""; current; current = current.slice(0, current.lastIndexOf("/"))) {
    const target = targets.get(current);
    if (target) return { ...target, source_path: path };
  }
  return { page_index: null, element_id: null, node_key: null, source_path: path ?? xpath };
}

function invalidSchemaFindings(validation: Extract<BrowserXsdValidation, { status: "invalid" }>, document: PageDocumentDTO): ValidationFinding[] {
  if (validation.diagnostics.length === 0) {
    return [{
      rule_id: "XML.SCHEMA_INVALID",
      severity: "error",
      message: `The document does not conform to the pinned ${validation.schemaLabel} schema.`,
      target: { page_index: null, element_id: null, node_key: null, source_path: null },
      evidence: { schema_id: validation.schemaId, schema_label: validation.schemaLabel },
      remediation: `Correct the XML so it conforms to ${validation.schemaLabel}.`,
    }];
  }

  const targets = selectableTargets(document);
  return validation.diagnostics.map((diagnostic) => ({
    rule_id: "XML.SCHEMA_INVALID",
    severity: "error" as const,
    message: diagnostic.message,
    target: schemaTarget(targets, diagnostic.path, diagnostic.xpath),
    evidence: {
      schema_id: validation.schemaId,
      schema_label: validation.schemaLabel,
      file: diagnostic.file,
      line: diagnostic.line,
      column: diagnostic.column,
      xpath: diagnostic.xpath,
      libxml2_level: diagnostic.level,
    },
    remediation: `Correct the XML so it conforms to ${validation.schemaLabel}.`,
  }));
}

export function exportSchemaValidation(validation: BrowserXsdValidation): SchemaValidationExport {
  if (validation.status === "idle" || validation.status === "validating") {
    return {
      status: "pending",
      schema_id: validation.status === "validating" ? validation.schemaId : null,
      schema_label: validation.status === "validating" ? validation.schemaLabel : null,
      diagnostic_count: 0,
    };
  }
  if (validation.status === "unsupported") {
    return {
      status: "unsupported",
      schema_id: null,
      schema_label: null,
      reason: validation.reason,
      diagnostic_count: 0,
    };
  }
  if (validation.status === "error") {
    return {
      status: "error",
      schema_id: validation.schemaId,
      schema_label: validation.schemaLabel,
      reason: validation.message,
      stage: validation.stage,
      diagnostic_count: validation.diagnostics.length,
    };
  }
  return {
    status: validation.status,
    schema_id: validation.schemaId,
    schema_label: validation.schemaLabel,
    diagnostic_count: validation.diagnostics.length,
  };
}

export function combineValidationReport(base: ValidationReport, xsd: BrowserXsdValidation, document: PageDocumentDTO): CombinedValidationReport {
  const extra = xsd.status === "invalid" ? invalidSchemaFindings(xsd, document) : [];
  const findings = [...extra, ...base.findings];
  return {
    ...base,
    validator_version: COMBINED_VALIDATOR_VERSION,
    summary: summarizeFindings(findings),
    findings,
    schema_validation: exportSchemaValidation(xsd),
  };
}
