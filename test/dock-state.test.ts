/** The assistant dock's remembered layout (cookie read by the guide layout's loader). */
import { describe, expect, test } from "bun:test";
import { DOCK_DEFAULT_WIDTH, DOCK_MIN_WIDTH, parseDock } from "../app/components/ask/dock-state";

const headers = (init: Record<string, string> = {}) => new Headers(init);
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36";

describe("parseDock", () => {
  test("reads a saved layout", () => {
    expect(parseDock("w.0.529", headers())).toEqual({ wide: true, open: false, width: 529 });
    expect(parseDock("n.1.400", headers({ "User-Agent": MAC }))).toEqual({ wide: false, open: true, width: 400 });
  });

  test("clamps the width", () => {
    expect(parseDock("w.1.10", headers()).width).toBe(DOCK_MIN_WIDTH);
    expect(parseDock("w.1.9999", headers()).width).toBe(1200);
  });

  test("first visit (or junk): phones get the drawer, everyone else the open dock", () => {
    const open = { open: true, width: DOCK_DEFAULT_WIDTH };
    expect(parseDock(undefined, headers({ "User-Agent": MAC }))).toEqual({ wide: true, ...open });
    expect(parseDock(null, headers({ "User-Agent": IPHONE }))).toEqual({ wide: false, ...open });
    expect(parseDock("x", headers({ "Sec-CH-UA-Mobile": "?1" }))).toEqual({ wide: false, ...open });
    expect(parseDock("w.1.400; evil=1", headers())).toEqual({ wide: true, ...open });
  });
});
