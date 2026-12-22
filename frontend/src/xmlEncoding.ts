const DECLARATION_RE = /^<\?xml\s[^?]*?\bencoding\s*=\s*(["'])([A-Za-z][A-Za-z0-9._-]*)\1/;
const DECLARATION_PROBE_BYTES = 512;

function startsWith(bytes: Uint8Array, ...prefix: number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

/** Encoding per XML 1.0 appendix F: byte-order mark, UTF-16 byte pattern, declaration, then UTF-8. */
export function detectXmlEncoding(bytes: Uint8Array): string {
  if (startsWith(bytes, 0xef, 0xbb, 0xbf)) return "utf-8";
  if (startsWith(bytes, 0xfe, 0xff) || startsWith(bytes, 0x00, 0x3c)) return "utf-16be";
  if (startsWith(bytes, 0xff, 0xfe) || startsWith(bytes, 0x3c, 0x00)) return "utf-16le";
  const head = String.fromCharCode(...bytes.subarray(0, DECLARATION_PROBE_BYTES));
  const declared = DECLARATION_RE.exec(head)?.[2].toLowerCase() ?? "utf-8";
  // The declaration was readable one byte at a time, so the content cannot really be UTF-16.
  return declared.startsWith("utf-16") ? "utf-8" : declared;
}

/** Decode strictly: a replacement character would otherwise reach the corrected export unnoticed. */
export function decodeXml(bytes: Uint8Array): string {
  const encoding = detectXmlEncoding(bytes);
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(encoding, { fatal: true });
  } catch {
    throw new Error(`Unsupported XML encoding ${JSON.stringify(encoding)}.`);
  }
  try {
    return decoder.decode(bytes);
  } catch {
    throw new Error(`The XML contains bytes that are not valid ${encoding.toUpperCase()}. Check its encoding declaration.`);
  }
}

export async function readXmlFile(file: File): Promise<string> {
  return decodeXml(new Uint8Array(await file.arrayBuffer()));
}

/** Exports are always written as UTF-8, so the declaration has to say so. */
export function declareUtf8(xml: string): string {
  return xml.replace(DECLARATION_RE, (declaration, quote: string, encoding: string) => (
    encoding.toLowerCase() === "utf-8"
      ? declaration
      : `${declaration.slice(0, declaration.length - encoding.length - 1)}UTF-8${quote}`
  ));
}
