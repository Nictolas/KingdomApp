import { Platform } from "react-native";
import { createAsyncStoragePersistentStorage } from "./asyncStorageAdapter.ts";
import { EncryptedSaveStorage, ENCRYPTED_SAVE_PREFIX, ENCRYPTED_SAVE_SLOTS, type SaveCipher } from "./encryptedSaveStorage.ts";
import { CheckpointedStorage } from "./checkpointedStorage.ts";
import { deserializeSave } from "./saveSerializer.ts";
import type { PersistentStorage } from "./storage.ts";
import { PLAYABLE_SAVE_KEY, isPlayableKingdom } from "../game/sectorPlayableModel";

const ANOMALY = "mykingdom.save.integrity.review-required.v1";

/** Future P2P callers must fail closed; this does not authorize or enable a trade. */
export async function requiresSaveIntegrityReview(): Promise<boolean> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return true;
  try {
    const SecureStore = await import("expo-secure-store");
    return (await SecureStore.getItemAsync(ANOMALY)) !== null;
  } catch { return true; }
}

const KEY = "mykingdom.local-save.aes256gcm.key.v1";
const MAIN_MIGRATION = "mykingdom.local-save.aes256gcm.migration.done.v1";
const SECTOR_MIGRATION = "mykingdom.sector-save.aes256gcm.migration.done.v1";
const MAIN_ANCHOR = "mykingdom.main.checkpoint.v1";
const SECTOR_ANCHOR = "mykingdom.sector.checkpoint.v1";
let mainPromise: Promise<PersistentStorage> | undefined;
let sectorPromise: Promise<PersistentStorage> | undefined;
let initialization: Promise<void> = Promise.resolve();

function initialize(mode: "main" | "sector"): Promise<PersistentStorage> {
  const operation = initialization.then(() => build(mode));
  initialization = operation.then(() => undefined, () => undefined);
  return operation;
}
export function createGameSaveStorage(): Promise<PersistentStorage> {
  return mainPromise ??= initialize("main").catch(e => { mainPromise = undefined; throw e; });
}
export function createSectorSaveStorage(): Promise<PersistentStorage> {
  return sectorPromise ??= initialize("sector").catch(e => { sectorPromise = undefined; throw e; });
}

async function build(mode: "main" | "sector"): Promise<PersistentStorage> {
  const raw = await createAsyncStoragePersistentStorage();
  if (Platform.OS !== "android" && Platform.OS !== "ios") return raw;
  const [Crypto, SecureStore] = await Promise.all([import("expo-crypto"), import("expo-secure-store")]);
  const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  const reportAnomaly = async () => { await SecureStore.setItemAsync(ANOMALY, "yes", options); };
  const migration = mode === "main" ? MAIN_MIGRATION : SECTOR_MIGRATION;
  const anchorFlag = mode === "main" ? MAIN_ANCHOR : SECTOR_ANCHOR;
  const slots: readonly string[] = mode === "main" ? ENCRYPTED_SAVE_SLOTS : [PLAYABLE_SAVE_KEY];
  const migrated = await SecureStore.getItemAsync(migration) === "yes";
  const anchored = await SecureStore.getItemAsync(anchorFlag) === "yes";
  let keyHex = await SecureStore.getItemAsync(KEY);
  if (!keyHex) {
    const allSlots = [...ENCRYPTED_SAVE_SLOTS, PLAYABLE_SAVE_KEY];
    const existing = await Promise.all(allSlots.map(s => raw.getItem(s)));
    const markers = await Promise.all([MAIN_MIGRATION, SECTOR_MIGRATION, MAIN_ANCHOR, SECTOR_ANCHOR].map(s => SecureStore.getItemAsync(s)));
    if (markers.some(Boolean) || existing.some(v => v?.startsWith("mk:"))) {
      await reportAnomaly();
      throw new Error("Chiave protetta perduta: non sovrascrivere il salvataggio.");
    }
    const key = await Crypto.AESEncryptionKey.generate(256);
    keyHex = await key.encoded("hex");
    await SecureStore.setItemAsync(KEY, keyHex, options);
  }
  const key = await Crypto.AESEncryptionKey.import(keyHex, "hex");
  const utf8 = new TextEncoder();
  const decoder = new TextDecoder();
  const aad = (slot: string) => utf8.encode("mykingdom-save-slot:v1:" + slot);
  const cipher: SaveCipher = {
    async encrypt(slot, plaintext) {
      const sealed = await Crypto.aesEncryptAsync(utf8.encode(plaintext), key, { additionalData: aad(slot) });
      const value = await sealed.combined("base64");
      if (typeof value !== "string") throw new Error("Formato cifratura inatteso.");
      return value;
    },
    async decrypt(slot, ciphertext) {
      const plain = await Crypto.aesDecryptAsync(Crypto.AESSealedData.fromCombined(ciphertext), key,
        { additionalData: aad(slot), output: "bytes" });
      if (!(plain instanceof Uint8Array)) throw new Error("Dati decifrati non validi.");
      return decoder.decode(plain);
    }
  };
  const anchorKey = (slot: string) => anchorFlag + "." + slots.indexOf(slot);
  const checkpointed = new CheckpointedStorage(raw, {
    get: slot => SecureStore.getItemAsync(anchorKey(slot)),
    put: (slot, value) => SecureStore.setItemAsync(anchorKey(slot), value, options)
  }, value => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value), reportAnomaly);
  if (!anchored) {
    await checkpointed.initialize(slots);
    await SecureStore.setItemAsync(anchorFlag, "yes", options);
  }
  const storage = new EncryptedSaveStorage(checkpointed, cipher, slots);
  if (!migrated) {
    // Validate each copy independently so a damaged primary cannot hide a valid backup.
    const candidates: Array<{slot: string; value: string}> = [];
    let validLegacyOrEncrypted = 0, invalidLegacy = 0;
    for (const slot of slots) {
      try {
        const value = await checkpointed.getItem(slot);
        if (value === null) continue;
        const isEncrypted = value.startsWith(ENCRYPTED_SAVE_PREFIX);
        const plain = isEncrypted ? await storage.getItem(slot) : value;
        if (plain === null) throw new Error("Copia mancante");
        if (mode === "main") deserializeSave(plain);
        else if (!isPlayableKingdom(JSON.parse(plain))) throw new Error("Salvataggio settori non valido.");
        validLegacyOrEncrypted++;
        if (!isEncrypted) candidates.push({slot, value});
      } catch { invalidLegacy++; }
    }
    if (invalidLegacy && !validLegacyOrEncrypted) {
      throw new Error("Nessuna copia precedente valida. I dati originali sono preservati.");
    }
    for (const {slot, value} of candidates) {
      await storage.setItem(slot, value);
      if (await storage.getItem(slot) !== value) throw new Error("Verifica della migrazione non riuscita.");
    }
    await SecureStore.setItemAsync(migration, "yes", options);
  }
  let valid = 0, failed = 0;
  for (const slot of slots) {
    try {
      const value = await storage.getItem(slot);
      if (value === null) continue;
      if (mode === "main") deserializeSave(value);
      else if (!isPlayableKingdom(JSON.parse(value))) throw new Error("Salvataggio settori non valido.");
      valid++;
    } catch { failed++; }
  }
  if (failed) await reportAnomaly();
  if (failed && !valid) throw new Error("Salvataggio manomesso o illeggibile. Nessuna copia valida: dati preservati.");
  return storage;
}
