import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { Full } from "../store";
import { native } from "./storage";

const directory =
  Capacitor.getPlatform() === "ios" ? Directory.LibraryNoCloud : Directory.Data;
const enabled = native && Capacitor.isPluginAvailable("Filesystem");
interface PackInfo {
  name: string;
  rev: number;
  size: number;
}
const catalogues = new Map<string, Promise<Map<string, PackInfo>>>();
let serial = Promise.resolve();
function ordered<T>(job: () => Promise<T>) {
  const result = serial.then(job);
  serial = result.then(
    () => {},
    () => {},
  );
  return result;
}
async function folder(scope: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(scope),
  );
  return (
    "practice/" +
    Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("")
  );
}
async function load(scope: string) {
  const list = new Map<string, PackInfo>();
  if (!enabled) return list;
  const path = await folder(scope);
  const result = await Filesystem.readdir({ directory, path }).catch(
    async () => {
      await Filesystem.mkdir({ directory, path, recursive: true });
      return Filesystem.readdir({ directory, path });
    },
  );
  for (const file of result.files) {
    const match = /^([\w-]+)\.(\d+)\.json$/.exec(file.name);
    if (match)
      list.set(match[1], {
        name: file.name,
        rev: Number(match[2]),
        size: file.size,
      });
  }
  return list;
}
function catalogue(scope: string) {
  let pending = catalogues.get(scope);
  if (!pending) {
    pending = load(scope).catch((e) => {
      catalogues.delete(scope);
      throw e;
    });
    catalogues.set(scope, pending);
  }
  return pending;
}
export async function packInfo(scope: string, id: string) {
  return (await catalogue(scope)).get(id);
}
export async function readPack(scope: string, id: string, rev: number) {
  const file = await packInfo(scope, id);
  if (!file || file.rev !== rev) return;
  const { data } = await Filesystem.readFile({
    path: `${await folder(scope)}/${file.name}`,
    directory,
    encoding: Encoding.UTF8,
  });
  if (typeof data !== "string") return;
  const parsed: Full = JSON.parse(data);
  if (
    parsed.id === id &&
    parsed.rev === rev &&
    Array.isArray(parsed.questions) &&
    parsed.questions.length === parsed.count
  )
    return parsed;
}
export function savePack(scope: string, bank: Full) {
  return ordered(async () => {
    if (
      !enabled ||
      bank.ownership === "official" ||
      !/^[\w-]+$/.test(bank.id) ||
      !Number.isSafeInteger(bank.rev) ||
      bank.count !== bank.questions.length
    )
      throw Error("题包不可用，请重新获取");
    const list = await catalogue(scope);
    const dir = await folder(scope);
    const prev = list.get(bank.id);
    const name = `${bank.id}.${bank.rev}.json`;
    const data = JSON.stringify({ ...bank, code: "" });
    const tmp = `${dir}/${name}.part`;
    await Filesystem.writeFile({
      directory,
      path: tmp,
      data,
      encoding: Encoding.UTF8,
      recursive: true,
    });
    await Filesystem.rename({ directory, from: tmp, to: `${dir}/${name}` });
    const info = { name, rev: bank.rev, size: new Blob([data]).size };
    list.set(bank.id, info);
    if (prev && prev.name !== name)
      await Filesystem.deleteFile({ directory, path: `${dir}/${prev.name}` });
    return info;
  });
}
export function removePack(scope: string, id: string) {
  return ordered(async () => {
    const list = await catalogue(scope);
    const file = list.get(id);
    if (!file) return;
    await Filesystem.deleteFile({
      directory,
      path: `${await folder(scope)}/${file.name}`,
    });
    list.delete(id);
  });
}
export async function prunePacks(scope: string, allowed: Set<string>) {
  if (!enabled) return;
  const list = await catalogue(scope);
  for (const id of list.keys())
    if (!allowed.has(id)) await removePack(scope, id);
}
export async function clearPacks(scope: string, ask = false) {
  if (!enabled) return;
  if (
    ask &&
    (!(await catalogue(scope)).size ||
      !confirm(
        "同时删除此账号下载的离线题包？选择取消可保留题包，仍会退出登录。",
      ))
  )
    return;
  await ordered(async () => {
    await catalogue(scope);
    await Filesystem.rmdir({
      directory,
      path: await folder(scope),
      recursive: true,
    });
    catalogues.delete(scope);
  });
}
