import { describe, expect, it } from "vitest";

import { cursorIndex, stepCursor, wrapIndex } from "./listCursor";

describe("list cursor", () => {
  it("wraps previous/next navigation", () => {
    expect(wrapIndex(2, 2)).toBe(0);
    expect(wrapIndex(-1, 2)).toBe(1);
    expect(wrapIndex(4, 0)).toBe(0);
  });

  it("keeps its place when an edit removes the current entry", () => {
    const keys = ["a", "b", "c", "d"];
    const cursor = { key: "c", index: 2 };
    expect(cursorIndex(keys, cursor)).toBe(2);
    expect(stepCursor(keys, cursor, 1)).toBe(3);
    const corrected = ["a", "b", "d"];
    expect(cursorIndex(corrected, cursor)).toBeNull();
    expect(corrected[stepCursor(corrected, cursor, 1)]).toBe("d");
    expect(corrected[stepCursor(corrected, cursor, -1)]).toBe("b");
    expect(cursorIndex(["z", ...keys], cursor)).toBe(3);
    expect(stepCursor(keys, null, 1)).toBe(0);
    expect(stepCursor([], cursor, 1)).toBe(0);
  });
});
