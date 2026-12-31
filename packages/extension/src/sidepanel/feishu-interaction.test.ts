import test from "node:test";
import assert from "node:assert/strict";
import { mergeInteractions, pendingInteractionForSession } from "./feishu-interaction.ts";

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

test("only the earliest pending interaction is rendered per session", () => {
 const late = {id:"late",sessionId:"main",kind:"permission",title:"Late",resolved:false,expiresAt:30};
 const early = {id:"early",sessionId:"main",kind:"permission",title:"Early",resolved:false,expiresAt:10};
 const other = {id:"other",sessionId:"group",kind:"permission",title:"Other",resolved:false,expiresAt:5};
 const done = {id:"done",sessionId:"main",kind:"permission",title:"Done",resolved:true,expiresAt:1};
 const state = mergeInteractions({}, [late, early, other, done]);
 assert.equal(pendingInteractionForSession(state, "main")?.id, "early");
 const next = mergeInteractions(state, {...early, resolved:true, summary:"Selected"});
 assert.equal(pendingInteractionForSession(next, "main")?.id, "late");
 assert.equal(pendingInteractionForSession(next, "group")?.id, "other");
 assert.equal(pendingInteractionForSession(next, "missing"), undefined);
});
