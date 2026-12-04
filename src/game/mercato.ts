import type { OrdineMercato, Risorsa } from "../types";

/** Reject invalid inputs, not unusual wealth or legitimate fractional quantities. */
export function importoOrdineValido(tipo: unknown, quantità: unknown, prezzoUnitario: unknown): boolean {
  return (tipo === "compra" || tipo === "vendi") &&
    typeof quantità === "number" && Number.isFinite(quantità) && quantità > 0 &&
    typeof prezzoUnitario === "number" && Number.isFinite(prezzoUnitario) && prezzoUnitario > 0 &&
    Number.isFinite(quantità * prezzoUnitario) && quantità * prezzoUnitario > 0;
}

export type AggiungiOrdineMercatoInput = {
  tipo: "compra" | "vendi";
  risorsaId: number;
  quantità: number;
  prezzoUnitario: number;
  ordiniCorrenti: OrdineMercato[];
  risorse: Risorsa[];
  /** Saldo Tesoro (monete colonia). */
  moneteGiocatore: number;
};

export type AggiungiOrdineMercatoResult =
  | { success: false }
  | { success: true; nuovoOrdine: OrdineMercato };

/** Applica le regole di validazione e, se valide, restituisce un nuovo ordine di mercato. */
export function aggiungiOrdineMercatoPuro({
  tipo,
  risorsaId,
  quantità,
  prezzoUnitario,
  ordiniCorrenti,
  risorse,
  moneteGiocatore
}: AggiungiOrdineMercatoInput): AggiungiOrdineMercatoResult {
  if (!importoOrdineValido(tipo, quantità, prezzoUnitario)) {
    return { success: false };
  }

  const risorsa = risorse.find((r) => r.id === risorsaId);
  if (!risorsa || risorsa.nome === "Crediti") {
    return { success: false };
  }

  if (tipo === "compra") {
    const costo = quantità * prezzoUnitario;
    const moneteImpegnate = ordiniCorrenti
      .filter((o) => o.tipo === "compra")
      .reduce((s, o) => s + o.quantità * o.prezzoUnitario, 0);
    if (moneteGiocatore - moneteImpegnate < costo) {
      return { success: false };
    }
  } else {
    const qtàGiàInVendita = ordiniCorrenti
      .filter((o) => o.tipo === "vendi" && o.risorsaId === risorsaId)
      .reduce((s, o) => s + o.quantità, 0);
    if (risorsa.quantità - qtàGiàInVendita < quantità) {
      return { success: false };
    }
  }

  const newId =
    ordiniCorrenti.length === 0 ? 1 : Math.max(...ordiniCorrenti.map((o) => o.id)) + 1;

  return {
    success: true,
    nuovoOrdine: { id: newId, tipo, risorsaId, quantità, prezzoUnitario }
  };
}

/** Delta risorse materiali dovuto agli ordini (anteprima; il Tesoro è a parte). */
export function calcolaDeltaOrdiniMercatoPuro(
  ordiniMercato: OrdineMercato[],
  risorse: Risorsa[]
): Record<string, number> {
  const delta: Record<string, number> = {};

  ordiniMercato.forEach((ordine) => {
    if (!importoOrdineValido(ordine.tipo, ordine.quantità, ordine.prezzoUnitario)) return;
    const risorsa = risorse.find((r) => r.id === ordine.risorsaId);
    if (!risorsa || risorsa.nome === "Crediti") return;
    const nomeRisorsa = risorsa.nome;
    if (ordine.tipo === "compra") {
      delta[nomeRisorsa] = (delta[nomeRisorsa] ?? 0) + ordine.quantità;
    } else {
      delta[nomeRisorsa] = (delta[nomeRisorsa] ?? 0) - ordine.quantità;
    }
  });

  return delta;
}

/** Delta Tesoro (monete) dagli ordini di mercato in coda. */
export function calcolaDeltaTesoroOrdiniMercato(ordiniMercato: OrdineMercato[]): number {
  let delta = 0;
  for (const ordine of ordiniMercato) {
    if (!importoOrdineValido(ordine.tipo, ordine.quantità, ordine.prezzoUnitario)) continue;
    const importo = ordine.quantità * ordine.prezzoUnitario;
    if (ordine.tipo === "compra") delta -= importo;
    else delta += importo;
  }
  return delta;
}
