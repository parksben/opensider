import test from "node:test";
import assert from "node:assert/strict";
import { mergeInteractions } from "./feishu-interaction.ts";

test("resolved cards cannot be revived by stale snapshots and sessions stay isolated", () => {
 const a = {id:"a",sessionId:"main",kind:"permission",title:"Permission",resolved:false};
 const b = {...a,id:"b",sessionId:"group"};
 const pending=mergeInteractions({},[a,b]);
 const resolved=mergeInteractions(pending,{...a,resolved:true,summary:"Done"});
 const replay=mergeInteractions(resolved,[a,b]);
 assert.equal(replay.a.resolved,true);
 assert.equal(replay.a.summary,"Done");
 assert.equal(replay.b.resolved,false);
 assert.equal(replay.b.sessionId,"group");
});
