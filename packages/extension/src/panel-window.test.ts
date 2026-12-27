import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fitDetachedPanelWindow } from "./panel-window.ts";

describe("fitDetachedPanelWindow", () => {
  it("uses a 3:2 default when no display work area is available", () => {
    assert.deepEqual(fitDetachedPanelWindow(), { width: 1230, height: 820 });
  });

  it("centers a 3:2 window inside a desktop work area", () => {
    const bounds = fitDetachedPanelWindow({ left: 0, top: 25, width: 1440, height: 875 });
    assert.deepEqual(bounds, { width: 1230, height: 820, left: 105, top: 53 });
    assert.equal(bounds.width, (bounds.height / 2) * 3);
  });

  it("shrinks both axes to fit a narrow or short work area without leaving it", () => {
    for (const area of [
      { left: 0, top: 0, width: 1280, height: 770 },
      { left: 100, top: 50, width: 900, height: 800 },
      { left: -1280, top: 0, width: 1280, height: 720 },
    ]) {
      const bounds = fitDetachedPanelWindow(area);
      assert.equal(bounds.width, (bounds.height / 2) * 3);
      assert.ok(bounds.left !== undefined && bounds.top !== undefined);
      assert.ok(bounds.left >= area.left);
      assert.ok(bounds.top >= area.top);
      assert.ok(bounds.left + bounds.width <= area.left + area.width);
      assert.ok(bounds.top + bounds.height <= area.top + area.height);
    }
  });
});
