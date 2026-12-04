import type { SaveEnvelopeV1 } from "../persistence/saveTypes.ts";

export type TradeIntegrityResult =
  | { ready: true }
  | { ready: false; reason: "review-required" | "save-not-ready" | "storage-unavailable" };

export type TradeIntegrityDependencies = {
  requiresReview(): Promise<boolean>;
  readPrimary(): Promise<SaveEnvelopeV1 | null>;
  readTemp(): Promise<SaveEnvelopeV1 | null>;
};

/** Local readiness check, NOT permission to transfer or proof of peer honesty.
 * Future commit code must run this under the same game-state/save transaction
 * lock, and independently verify balances, reservations and reconciliation.
 * No amount-based heuristics, no punishment, no deletion or mutation.
 */
export async function checkTradeSaveIntegrity(
  deps: TradeIntegrityDependencies, expectedSaveId: string
): Promise<TradeIntegrityResult> {
  try {
    if (await deps.requiresReview()) return { ready: false, reason: "review-required" };
    if (!expectedSaveId) return { ready: false, reason: "save-not-ready" };
    // A temp copy can indicate a pending or interrupted commit.
    if (await deps.readTemp() !== null) return { ready: false, reason: "save-not-ready" };
    const primary = await deps.readPrimary();
    if (await deps.requiresReview()) return { ready: false, reason: "review-required" };
    if (!primary || primary.metadata.saveId !== expectedSaveId ||
        primary.payload.gamePhase !== "running" || await deps.readTemp() !== null) {
      return { ready: false, reason: "save-not-ready" };
    }
    if (await deps.requiresReview()) return { ready: false, reason: "review-required" };
    return { ready: true };
  } catch {
    return { ready: false, reason: "storage-unavailable" };
  }
}
