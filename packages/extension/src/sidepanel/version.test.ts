import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAutoPopupRelease,
  compareVersions,
  displayVersion,
  isNewer,
  parseReleasePopupAt,
  releaseCheckLabelKey,
  RELEASE_POPUP_THROTTLE_MS,
} from "./version.ts";

describe("compareVersions", () => {
  it("compares dotted numbers and ignores the v prefix", () => {
    assert.equal(compareVersions("v0.3.0", "0.2.9"), 1);
    assert.equal(compareVersions("0.2.0", "v0.2.0"), 0);
    assert.equal(compareVersions("0.1", "0.1.1"), -1);
    assert.equal(compareVersions("1.0.0", "1.0"), 0);
  });

  it("treats dev and malformed values as not comparable", () => {
    assert.equal(isNewer("v0.2.0", "dev"), false);
    assert.equal(isNewer("v0.2.0", undefined), false);
    assert.equal(isNewer(undefined, "0.1.0"), false);
    assert.equal(isNewer("v0.2.0-beta.1", "0.1.0"), false);
  });
});

describe("isNewer", () => {
  it("reports only real upgrades", () => {
    assert.equal(isNewer("v0.2.0", "0.1.0"), true);
    assert.equal(isNewer("v0.2.0", "0.2.0"), false);
    assert.equal(isNewer("v0.2.0", "0.3.0"), false);
  });
});

describe("displayVersion", () => {
  it("drops the tag prefix so every version row looks the same", () => {
    assert.equal(displayVersion("v0.2.2"), "0.2.2");
    assert.equal(displayVersion("0.2.2"), "0.2.2");
    assert.equal(displayVersion(" V0.2.2 "), "0.2.2");
    assert.equal(displayVersion(""), undefined);
    assert.equal(displayVersion(undefined), undefined);
    assert.equal(displayVersion("dev"), "dev");
  });
});

describe("releaseCheckLabelKey", () => {
  it("gives every check state its own button label", () => {
    assert.equal(releaseCheckLabelKey("idle"), "checkUpdate");
    assert.equal(releaseCheckLabelKey("checking"), "checkingUpdate");
    assert.equal(releaseCheckLabelKey("current"), "checkUpdateCurrent");
    assert.equal(releaseCheckLabelKey("failed"), "checkUpdateFailed");
  });
});

describe("update popup throttle", () => {
  it("allows the first prompt and blocks repeated prompts for one hour", () => {
    const now = 1_700_000_000_000;
    assert.equal(canAutoPopupRelease(0, now), true);
    assert.equal(canAutoPopupRelease(now - RELEASE_POPUP_THROTTLE_MS + 1, now), false);
    assert.equal(canAutoPopupRelease(now - RELEASE_POPUP_THROTTLE_MS, now), true);
  });

  it("parses persisted timestamps safely", () => {
    assert.equal(parseReleasePopupAt(123), 123);
    assert.equal(parseReleasePopupAt("456"), 456);
    assert.equal(parseReleasePopupAt(undefined), 0);
    assert.equal(parseReleasePopupAt("nope"), 0);
    assert.equal(parseReleasePopupAt(-5), 0);
  });
});
