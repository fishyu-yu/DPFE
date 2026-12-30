import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Full, Home } from "./store";

interface PracticeDB extends DBSchema {
  homes: { key: string; value: Home };
  banks: { key: [string, string]; value: Full };
}

let connection: Promise<IDBPDatabase<PracticeDB>> | undefined;
function database() {
  return (connection ??= openDB<PracticeDB>("dpfe-practice", 1, {
    upgrade(db) {
      db.createObjectStore("homes");
      db.createObjectStore("banks");
    },
    terminated() {
      connection = undefined;
    },
  }).catch((error) => {
    connection = undefined;
    throw error;
  }));
}

export const practiceScope = (server: string, user: string) =>
  JSON.stringify([server, user]);
const bankRange = (scope: string) => IDBKeyRange.bound([scope], [scope, []]);

export async function clearPractice(scope: string) {
  const db = await database();
  const tx = db.transaction(["homes", "banks"], "readwrite");
  await Promise.all([
    tx.objectStore("homes").delete(scope),
    tx.objectStore("banks").delete(bankRange(scope)),
    tx.done,
  ]);
}

export async function cachedHome(scope: string) {
  return (await database()).get("homes", scope);
}

export async function cacheHome(scope: string, home: Home) {
  const db = await database();
  const tx = db.transaction(["homes", "banks"], "readwrite");
  const homes = tx.objectStore("homes");
  const old = await homes.get(scope);
  if (old && old.version > home.version) {
    await tx.done;
    return;
  }
  const revisions = new Map(home.courses.map((c) => [c.id, c.rev]));
  for (const c of old?.courses ?? []) {
    if (revisions.get(c.id) !== c.rev)
      await tx.objectStore("banks").delete([scope, c.id]);
  }
  // Offline practice never grants administration, shares private codes or runs AI.
  await Promise.all([
    homes.put(
      {
        ...home,
        admin: false,
        canDemo: false,
        offline: true,
        courses: home.courses.map((c) => ({ ...c, code: "" })),
        ai: { ...home.ai, ready: false, base: "", model: "" },
      },
      scope,
    ),
    tx.done,
  ]);
}

export async function cacheProgress(
  scope: string,
  version: number,
  state: Home["state"],
) {
  const tx = (await database()).transaction("homes", "readwrite");
  const snapshot = await tx.store.get(scope);
  if (snapshot && version > snapshot.version)
    await tx.store.put({ ...snapshot, version, state }, scope);
  await tx.done;
}

export async function stagePack(scope: string, bank: Full) {
  const db = await database();
  await db.put("banks", { ...bank, code: "" }, [scope, bank.id]);
}

export async function cacheBank(scope: string, bank: Full) {
  const db = await database();
  const tx = db.transaction(["homes", "banks"], "readwrite");
  const snapshot = await tx.objectStore("homes").get(scope);
  if (snapshot?.courses.some((c) => c.id === bank.id && c.rev === bank.rev)) {
    await tx.objectStore("banks").put({ ...bank, code: "" }, [scope, bank.id]);
  }
  await tx.done;
}

export async function dropBank(scope: string, id: string) {
  await (await database()).delete("banks", [scope, id]);
}

export async function cachedBank(scope: string, id: string, rev: number) {
  const bank = await (await database()).get("banks", [scope, id]);
  if (bank?.id === id && bank.rev === rev && Array.isArray(bank.questions))
    return bank;
}
