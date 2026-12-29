import assert from "node:assert/strict";
import test from "node:test";
import { acceptsReplayBranch, shouldScrollFeishuAcceptance } from "./replay-boundary.ts";

test("retired ACP branches cannot be rebound by old replay",()=>{
 assert.equal(acceptsReplayBranch(["old-a","old-b"],"old-a"),false);
 assert.equal(acceptsReplayBranch(["old-a","old-b"],"fresh"),true);
});
test("only accepted Feishu turns for the selected session request scrolling",()=>{
 assert.equal(shouldScrollFeishuAcceptance("s","s","feishu"),true);
 assert.equal(shouldScrollFeishuAcceptance("s","other","feishu"),false);
 assert.equal(shouldScrollFeishuAcceptance("s","s","plugin"),false);
});
