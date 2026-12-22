import { describe, expect, it } from "vitest";

import { declareUtf8, decodeXml, detectXmlEncoding } from "./xmlEncoding";

const latin1 = (value: string): Uint8Array => Uint8Array.from(value, (character) => character.charCodeAt(0));
const utf16le = (value: string): Uint8Array => latin1(value).reduce((bytes, value8, index) => {
  bytes[index * 2] = value8;
  return bytes;
}, new Uint8Array(value.length * 2));

describe("XML encoding", () => {
  it("honours a declared single-byte encoding", () => {
    const xml = '<?xml version="1.0" encoding="ISO-8859-1"?><a t="été"/>';
    expect(decodeXml(latin1(xml))).toBe(xml);
  });

  it("defaults to UTF-8 and strips its byte-order mark", () => {
    const bytes = new TextEncoder().encode('\uFEFF<a t="été"/>');
    expect(decodeXml(bytes)).toBe('<a t="été"/>');
  });

  it("lets a byte-order mark win over the declaration", () => {
    const bytes = new TextEncoder().encode('\uFEFF<?xml version="1.0" encoding="ISO-8859-1"?><a t="é"/>');
    expect(decodeXml(bytes)).toContain('t="é"');
  });

  it("recognises UTF-16 without a byte-order mark", () => {
    const xml = '<?xml version="1.0" encoding="UTF-16"?><a t="é"/>';
    expect(decodeXml(utf16le(xml))).toBe(xml);
    expect(detectXmlEncoding(latin1(xml))).toBe("utf-8");
  });

  it("refuses undecodable or unknown input instead of inserting replacement characters", () => {
    expect(() => decodeXml(latin1('<a t="été"/>'))).toThrow(/not valid UTF-8/);
    expect(() => decodeXml(latin1('<?xml version="1.0" encoding="x-nope"?><a/>'))).toThrow(/Unsupported XML encoding/);
  });

  it("rewrites only the encoding of the declaration", () => {
    expect(declareUtf8(`<?xml version='1.0' encoding='ISO-8859-1' standalone='yes'?><a encoding="ISO-8859-1"/>`))
      .toBe(`<?xml version='1.0' encoding='UTF-8' standalone='yes'?><a encoding="ISO-8859-1"/>`);
    expect(declareUtf8('<?xml version="1.0"?><a/>')).toBe('<?xml version="1.0"?><a/>');
    expect(declareUtf8('<?xml version="1.0" encoding="utf-8"?><a/>')).toBe('<?xml version="1.0" encoding="utf-8"?><a/>');
  });
});
