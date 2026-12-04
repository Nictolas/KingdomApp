import { Platform } from "react-native";
import { createGameSaveStorage, requiresSaveIntegrityReview } from "../persistence/createGameSaveStorage";
import { SaveRepository } from "../persistence/saveRepository";
import { checkTradeSaveIntegrity, type TradeIntegrityResult } from "./tradeSaveIntegrity";

/** For future P2P integration; not called by current single-player game.
 * Call after successfully persisting the current snapshot and while holding
 * a game-state transaction lock. Never transmit the device key or save.
 */
export async function checkNativeTradeReadiness(expectedSaveId: string): Promise<TradeIntegrityResult> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    return { ready: false, reason: "storage-unavailable" };
  }
  try {
    const repo = new SaveRepository(await createGameSaveStorage());
    return await checkTradeSaveIntegrity({
      requiresReview: requiresSaveIntegrityReview,
      readPrimary: () => repo.loadPrimary(),
      readTemp: () => repo.loadTemp()
    }, expectedSaveId);
  } catch {
    return { ready: false, reason: "storage-unavailable" };
  }
}
