import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CheckpointedStorage, SaveCheckpointError } from "../src/persistence/checkpointedStorage.ts";
import { MemoryPersistentStorage } from "./memory-persistent-storage.mjs";
const hash = async v => createHash("sha256").update(v).digest("hex");
function setup() {
  const raw = new MemoryPersistentStorage();
  const map = new Map();
  const anchors = { get: async k => map.get(k) ?? null, put: async (k,v) => { map.set(k,v); } };
  return {raw,map,anchors,storage:new CheckpointedStorage(raw,anchors,hash)};
}
test("reject previous authentic ciphertext, plain edits and deletion", async () => {
  const {raw,storage}=setup(); await storage.initialize(["p"]);
  await storage.setItem("p","original"); await storage.setItem("p","new");
  for (const altered of ["original","edited",null]) {
    if (altered===null) await raw.removeItem("p"); else await raw.setItem("p",altered);
    await assert.rejects(() => storage.getItem("p"),SaveCheckpointError);
  }
  await storage.setItem("p","recovered"); assert.equal(await storage.getItem("p"),"recovered");
});
test("crash after raw write recovers pending fingerprint and rejects older state", async () => {
  const {raw,map,anchors,storage}=setup(); await storage.initialize(["p"]); await storage.setItem("p","old");
  map.set("p",JSON.stringify({current:await hash("old"),pending:await hash("next")}));
  await raw.setItem("p","next");
  const restarted=new CheckpointedStorage(raw,anchors,hash);
  assert.equal(await restarted.getItem("p"),"next");
  await raw.setItem("p","old"); await assert.rejects(() => restarted.getItem("p"),SaveCheckpointError);
});
test("crash before raw write retains original; explicit delete leaves a tombstone", async () => {
  const {raw,map,storage}=setup(); await storage.initialize(["p"]); await storage.setItem("p","old");
  map.set("p",JSON.stringify({current:await hash("old"),pending:await hash("next")}));
  assert.equal(await storage.getItem("p"),"old");
  await storage.removeItem("p"); assert.equal(await storage.getItem("p"),null);
  await raw.setItem("p","old"); await assert.rejects(() => storage.getItem("p"),SaveCheckpointError);
});
test("missing protected checkpoint fails closed and independent slots stay separate", async () => {
  const {raw,map,storage}=setup(); await storage.initialize(["p","b"]);
  await storage.setItem("p","one"); await storage.setItem("b","two");
  map.delete("p"); await assert.rejects(() => storage.getItem("p"),SaveCheckpointError);
  assert.equal(await storage.getItem("b"),"two");
});

test("a detected rollback triggers review even if the damaged copy is subsequently repaired", async () => {
  const {raw,anchors}=setup(); let reviews=0;
  const storage=new CheckpointedStorage(raw,anchors,hash,async()=>{reviews++;});
  await storage.initialize(["p"]); await storage.setItem("p","original"); await storage.setItem("p","new");
  await raw.setItem("p","original"); await assert.rejects(()=>storage.getItem("p"),SaveCheckpointError);
  assert.equal(reviews,1);
  await storage.setItem("p","recovered"); assert.equal(await storage.getItem("p"),"recovered");
  assert.equal(reviews,2);
});
