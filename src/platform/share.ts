import { Share } from "@capacitor/share";
import { native } from "./storage";

export async function shareText(title: string, text: string) {
  try {
    if (native) await Share.share({ title, text, dialogTitle: title });
    else if (navigator.share) await navigator.share({ title, text });
    else {
      await navigator.clipboard.writeText(text);
      return "已复制分享内容";
    }
  } catch (e) {
    if ((e as Error).name !== "AbortError" && !/cancel/i.test(String(e)))
      throw Error("无法分享，请稍后重试");
  }
}

export async function exportFile(file: File) {
  if (!native) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    return;
  }
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const target = {
    path: file.name.replace(/[^\p{L}\p{N}._-]/gu, "_"),
    directory: Directory.Cache,
  };
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const { uri } = await Filesystem.writeFile({ ...target, data });
  await Share.share({ files: [uri], title: file.name });
}
