import type { Element as XmlElement } from "@xmldom/xmldom";

function childrenNamed(element: XmlElement, name: string): XmlElement[] {
  return Array.from(element.childNodes).filter((node): node is XmlElement => (
    node.nodeType === 1 && ((node as XmlElement).localName || (node as XmlElement).tagName.split(":").at(-1)) === name
  ));
}

function encodedIndex(equiv: XmlElement): number {
  const raw = equiv.getAttribute("index")?.trim();
  const index = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(index) ? index : Number.POSITIVE_INFINITY;
}

function trimmedText(element: XmlElement | undefined): string | null {
  return element?.textContent?.trim() || null;
}

export function textEquivText(equiv: XmlElement): string | null {
  return trimmedText(childrenNamed(equiv, "Unicode")[0]) ?? trimmedText(childrenNamed(equiv, "PlainText")[0]);
}

/** PAGE: the lowest @index is the main text. Entries without an index follow, in document order. */
export function orderedTextEquivs(element: XmlElement): XmlElement[] {
  return childrenNamed(element, "TextEquiv")
    .map((equiv) => ({ equiv, index: encodedIndex(equiv) }))
    .sort((left, right) => (left.index === right.index ? 0 : left.index - right.index))
    .map(({ equiv }) => equiv);
}

/** The node behind the text shown as primary, so that an edit patches the reading the user saw. */
export function primaryTextNode(element: XmlElement): XmlElement | null {
  const equivs = orderedTextEquivs(element);
  const shown = equivs.find((equiv) => textEquivText(equiv) != null);
  for (const equiv of shown ? [shown] : equivs) {
    const node = childrenNamed(equiv, "Unicode")[0] ?? childrenNamed(equiv, "PlainText")[0];
    if (node) return node;
  }
  return null;
}
