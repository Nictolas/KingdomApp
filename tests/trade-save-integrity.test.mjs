import test from "node:test";
import assert from "node:assert/strict";
import {checkTradeSaveIntegrity} from "../src/multiplayer/tradeSaveIntegrity.ts";
import {createSaveEnvelope} from "./save-fixture.mjs";
const id="save-test-1";
function deps(overrides={}) {
  return {requiresReview:async()=>false,readPrimary:async()=>createSaveEnvelope(),readTemp:async()=>null,...overrides};
}
test("healthy current save passes readiness regardless of wealth or game mode",async()=>{
  for(const mode of ["avventura","creativa"]) for(const wealth of [0,1e12]){
    const s=createSaveEnvelope();s.payload.gameMode=mode;s.payload.colony.moneteGiocatore=wealth;
    assert.deepEqual(await checkTradeSaveIntegrity(deps({readPrimary:async()=>s}),id),{ready:true});
  }
});
test("anomaly prevents readiness even after save repair",async()=>{
  let reads=0;
  const r=await checkTradeSaveIntegrity(deps({requiresReview:async()=>true,readPrimary:async()=>{reads++;return createSaveEnvelope();}}),id);
  assert.deepEqual(r,{ready:false,reason:"review-required"});assert.equal(reads,0);
});
test("new integrity anomaly discovered while reading blocks readiness",async()=>{
  let flagged=false;
  const r=await checkTradeSaveIntegrity(deps({requiresReview:async()=>flagged,readPrimary:async()=>{flagged=true;return createSaveEnvelope();}}),id);
  assert.deepEqual(r,{ready:false,reason:"review-required"});
});
test("missing, mismatched and interrupted saves are not ready",async()=>{
  for(const [d,expected] of [[deps({readPrimary:async()=>null}),id],[deps(),"other"],[deps({readTemp:async()=>createSaveEnvelope()}),id],[deps(),""]]){
    assert.deepEqual(await checkTradeSaveIntegrity(d,expected),{ready:false,reason:"save-not-ready"});
  }
});
test("unreadable protected storage fails closed, not a cheating accusation",async()=>{
  assert.deepEqual(await checkTradeSaveIntegrity(deps({readPrimary:async()=>{throw Error("unavailable");}}),id),{ready:false,reason:"storage-unavailable"});
});
