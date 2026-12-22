import { describe, expect, it } from "vitest";

import { parseAltoString } from "./altoParser";
import { parseDocumentString } from "./documentParser";
import { flattenReadingOrderRefs } from "./pageModel";
import { applyWordTextEdits, createWordTextEdit } from "./wordEdits";

const ALTO_44 = `<?xml version="1.0"?>
<alto xmlns="http://www.loc.gov/standards/alto/ns-v4#" SCHEMAVERSION="4.4">
  <Description><MeasurementUnit>pixel</MeasurementUnit><sourceImageInformation><fileName>page.jpg</fileName></sourceImageInformation></Description>
  <Layout><Page ID="p1" WIDTH="1000" HEIGHT="2000" LANG="fra"><PrintSpace ID="ps" HPOS="0" VPOS="0" WIDTH="1000" HEIGHT="2000"><TextBlock ID="b1" HPOS="10" VPOS="20" WIDTH="300" HEIGHT="80"><TextLine ID="l1" HPOS="10" VPOS="20" WIDTH="300" HEIGHT="30" BASELINE="10 45 310 45"><String ID="w1" CONTENT="Bonjour" WC="0.98" HPOS="10" VPOS="20" WIDTH="100" HEIGHT="30"/></TextLine></TextBlock></PrintSpace></Page></Layout>
</alto>`;

describe("browser ALTO parser", () => {
  it("normalizes a v4.4 page", () => {
    const document = parseAltoString(ALTO_44);
    expect(document.source_version).toBe("4.4");
    expect(document.pages[0].width).toBe(1000);
    expect(document.pages[0].measurement_unit).toBe("pixel");
    expect(document.pages[0].regions[0].regions[0].lines[0].words[0].text_alternatives[0].text).toBe("Bonjour");
  });

  it("accepts a v2 namespace", () => {
    const xml = ALTO_44.replace("ns-v4#", "ns-v2#").replace('SCHEMAVERSION="4.4"', 'SCHEMAVERSION="2.1"');
    expect(parseAltoString(xml).source_version).toBe("2.1");
  });

  it("rejects DTD/entity declarations", () => {
    expect(() => parseAltoString(`<!DOCTYPE alto [<!ENTITY x SYSTEM "file:///etc/passwd">]><alto xmlns="http://www.loc.gov/standards/alto/ns-v4#"/>`)).toThrow(/DTD|entity/i);
  });

  it("rejects malformed XML", () => {
    expect(() => parseAltoString(`<alto xmlns="http://www.loc.gov/standards/alto/ns-v4#"><Layout>`)).toThrow(/XML|Malformed/i);
  });

  it("reads the BnF namespace and namespace-free ALTO, and says so", () => {
    const official = ' xmlns="http://www.loc.gov/standards/alto/ns-v4#" SCHEMAVERSION="4.4"';
    for (const declared of [' xmlns="http://bibnum.bnf.fr/ns/alto_prod"', ""]) {
      const document = parseDocumentString(ALTO_44.replace(official, declared));
      expect(document.source_format).toBe("alto");
      expect(document.source_version).toBeNull();
      expect(document.pages[0].regions[0].regions[0].lines[0].words[0].text_alternatives[0].text).toBe("Bonjour");
      expect(document.notices.map((entry) => entry.code)).toContain("alto.nonstandard_namespace");
    }
    expect(parseAltoString(ALTO_44).notices).toEqual([]);
    expect(() => parseDocumentString(ALTO_44.replace(official, ' xmlns="http://example.org/alto"'))).toThrow(/Unsupported/);
  });

  it("keeps references and groups interleaved in reading order", () => {
    const order = `<ReadingOrder><OrderedGroup ID="ro"><ElementRef IDREF="ps"/><OrderedGroup ID="g"><ElementRef IDREF="b1"/></OrderedGroup><ElementRef IDREF="l1"/></OrderedGroup></ReadingOrder>`;
    const page = parseAltoString(ALTO_44.replace("<PrintSpace", `${order}<PrintSpace`)).pages[0];
    expect(flattenReadingOrderRefs(page.reading_order)).toEqual(["ps", "b1", "l1"]);
  });

  it("rebuilds the line text after word edits, including words that were empty", () => {
    const words = `<SP/><String ID="w2" HPOS="1" VPOS="1" WIDTH="1" HEIGHT="1"/><SP/><String ID="w3" CONTENT="mon" HPOS="1" VPOS="1" WIDTH="1" HEIGHT="1"/><HYP CONTENT="-"/></TextLine>`;
    const document = parseAltoString(ALTO_44.replace("</TextLine>", words));
    const line = document.pages[0].regions[0].regions[0].lines[0];
    expect(line.text_alternatives[0].text).toBe("Bonjour  mon-");
    const edits = [["Salut", line.words[0]], ["\u00e0", line.words[1]]] as const;
    const edited = applyWordTextEdits(document, edits.map(([after, word]) => createWordTextEdit({
      targetKey: `word:${word.source_ref!.path}`, pageIndex: 0, elementId: word.element_id, sourcePath: word.source_ref!.path, before: "", after,
    })!));
    expect(edited.pages[0].regions[0].regions[0].lines[0].text_alternatives[0].text).toBe("Salut \u00e0 mon-");
  });
});
