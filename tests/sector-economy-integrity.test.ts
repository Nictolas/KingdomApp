import test from "node:test";
import assert from "node:assert/strict";
import { advancePlayableDay, applySectorAction, buildAtAvailableSpot, createPlayableKingdom, isPlayableKingdom, travelSector } from "../src/game/sectorPlayableModel";
test("reject implausible day-one resources, forged construction sequence and impossible wood",()=>{
 const base=createPlayableKingdom();
 for(const altered of [{...base,gold:50000},{...base,wood:50000},{...base,food:50000},{...base,nextBuilding:1000}]) assert.equal(isPlayableKingdom(altered),false);
 const forged=structuredClone(base); forged.sectors.nord.buildings[0].kind="shop";
 assert.equal(isPlayableKingdom(forged),false);
});
test("legitimate movement, production, building and demolition stay valid",()=>{
 let state=createPlayableKingdom();
 for(let i=0;i<30;i++){
   state=advancePlayableDay(state);
   state=travelSector(state,"sud");
   state=buildAtAvailableSpot(state,i%2?"farm":"shop");
   assert.equal(isPlayableKingdom(state),true);
   const building=state.sectors.sud.buildings.find(b=>b.builtByPlayer);
   if(building)state=applySectorAction(state,"demolish",building.x,building.y);
   assert.equal(isPlayableKingdom(state),true);
 }
});
