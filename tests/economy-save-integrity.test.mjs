import test from "node:test";
import assert from "node:assert/strict";
import {createSaveEnvelope} from "./save-fixture.mjs";
import {deserializeSave,serializeSave} from "../src/persistence/saveSerializer.ts";
import {SaveValidationError} from "../src/persistence/saveValidation.ts";
import {aggiungiOrdineMercatoPuro,calcolaDeltaOrdiniMercatoPuro,calcolaDeltaTesoroOrdiniMercato} from "../src/game/mercato.ts";
import * as inventoryModule from "../src/game/inventario.ts";
const {trasferisciCiboTraInventari,normalizzaInventarioGiocatore,normalizzaInventarioMensa} = inventoryModule.default ?? inventoryModule;
import {applicaZeccaGiornaliera,MONETE_PER_UNITA_METALLO} from "../src/game/zeccaProduzione.ts";

test("both game modes accept wealthy, depleted, fractional and currently unfunded pending orders",()=>{
  for(const mode of ["avventura","creativa"]){
    for(const saldo of [0,0.5,10**12]){
      const save=createSaveEnvelope();
      save.payload.gameMode=mode;
      save.payload.colony.moneteGiocatore=saldo;
      save.payload.colony.risorse[0].quantità=0;
      save.payload.colony.inventarioGiocatore[0].quantità=0;
      const restored=deserializeSave(serializeSave(save));
      assert.equal(restored.payload.colony.moneteGiocatore,saldo);
      assert.equal(restored.payload.colony.risorse[0].quantità,0);
      assert.equal(restored.payload.events.ordiniMercato.length,1);
    }
  }
});
test("malformed inventory and invalid market numbers rejected without arbitrary caps",()=>{
  for(const value of [NaN,Infinity,-Infinity,null,"100"]){
    const save=createSaveEnvelope();
    save.payload.colony.inventarioGiocatore[0].quantità=value;
    assert.throws(()=>serializeSave(save),SaveValidationError);
  }
  for(const [qty,price] of [[NaN,1],[1,Infinity],[0,2],[-1,2],[1e308,1e308]]){
    const save=createSaveEnvelope();
    Object.assign(save.payload.events.ordiniMercato[0],{quantità:qty,prezzoUnitario:price});
    assert.throws(()=>serializeSave(save),SaveValidationError);
    const input={tipo:"compra",risorsaId:2,quantità:qty,prezzoUnitario:price,ordiniCorrenti:[],risorse:save.payload.colony.risorse,moneteGiocatore:100};
    assert.equal(aggiungiOrdineMercatoPuro(input).success,false);
    assert.deepEqual(calcolaDeltaOrdiniMercatoPuro(save.payload.events.ordiniMercato,input.risorse),{});
    assert.equal(calcolaDeltaTesoroOrdiniMercato(save.payload.events.ordiniMercato),0);
  }
});
test("legitimate market purchase checks funds at order creation and permits fractional quantities",()=>{
  const save=createSaveEnvelope();
  const input={tipo:"compra",risorsaId:2,quantità:2.5,prezzoUnitario:3,ordiniCorrenti:[],risorse:save.payload.colony.risorse,moneteGiocatore:100};
  assert.equal(aggiungiOrdineMercatoPuro(input).success,true);
  assert.equal(aggiungiOrdineMercatoPuro({...input,moneteGiocatore:0}).success,false);
});
test("food transfer conserves total, including spending the entire source",()=>{
  const source=[{itemId:"mela",quantità:5}], dest=[{itemId:"mela",quantità:7}];
  const result=trasferisciCiboTraInventari(source,dest,"mela",5,normalizzaInventarioGiocatore,normalizzaInventarioMensa);
  assert.ok(result);
  assert.equal(result.da.find(x=>x.itemId==="mela").quantità,0);
  assert.equal(result.a.find(x=>x.itemId==="mela").quantità,12);
});
test("mint credits treasury only for metals actually consumed",()=>{
  const resources=[{id:1,nome:"Metalli",quantità:3,unità:"pezzi"}];
  const buildings=[{nome:"Zecca",stato:"Operativo",abitantiAssegnati:[1,2]}];
  const r=applicaZeccaGiornaliera(resources,buildings,100,1);
  assert.equal(r.risorse[0].quantità,0);
  assert.equal(r.moneteGiocatore,100+3*MONETE_PER_UNITA_METALLO);
  assert.equal(applicaZeccaGiornaliera(r.risorse,buildings,r.moneteGiocatore,1).moneteConiate,0);
});
