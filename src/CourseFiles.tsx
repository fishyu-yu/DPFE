import { useState } from "react";
import { Download } from "lucide-react";
import { request } from "./apiClient";
import { Button, LoadingLine, Popup } from "./common";
import { exportFile } from "./platform/share";
import { api, notify } from "./store";

type FileInfo = { name: string; format: string };
type Versions = {
  originals: (FileInfo & { id: string })[];
  supplement: FileInfo;
};

export function CourseFiles({ id }: { id: string }) {
  const [versions, setVersions] = useState<Versions>();
  const [busy, setBusy] = useState(false);
  const path = `course/${encodeURIComponent(id)}/files`;
  async function open() {
    setBusy(true);
    try {
      setVersions(await api<Versions>(path));
    } catch (error) {
      notify(error);
    } finally {
      setBusy(false);
    }
  }
  async function download(version: string, info: FileInfo) {
    setBusy(true);
    try {
      const response = await request(`${path}/${encodeURIComponent(version)}`);
      if (!response.ok) throw Error("文件不可用，请检查题库权限或稍后重试");
      const blob = await response.blob();
      const stem = info.name
        .replace(/\.[^.]*$/, "")
        .replace(/[^\p{L}\p{N}_ -]/gu, "_");
      if (!/^(txt|md|csv|xlsx|docx?|pdf|json|png|jpe?g|bin)$/.test(info.format))
        throw Error("文件格式不受支持");
      await exportFile(
        new File([blob], `${stem}.${info.format}`, { type: blob.type }),
      );
    } catch (error) {
      notify(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="icon"
        title="下载题库"
        aria-label="下载题库"
        disabled={busy}
        onClick={open}
      >
        <Download />
      </button>
      {versions && (
        <Popup title="下载题库" close={() => setVersions(undefined)}>
          <div className="grid min-w-0 gap-3">
            <strong>原始文件</strong>
            {!versions.originals.length ? (
              <p className="muted">原始版不可用：此题库未保存原始文件。</p>
            ) : (
              <>
                <small>
                  按上传时的内容保存，可能包含未识别的页面。请仅打开可信来源的文件。
                </small>
                {versions.originals.map((item) => (
                  <Button
                    key={item.id}
                    variant="outline"
                    disabled={busy}
                    onClick={() => download(item.id, item)}
                  >
                    <span className="truncate">{item.name}</span>
                  </Button>
                ))}
              </>
            )}
            <strong>AI 补充版</strong>
            <small>
              按当前题库重新排版，含已保存的答案、解析和来源。缺项标为待补充，不会调用
              AI。图片、扫描件、混合或未知格式导出为 PDF。
            </small>
            <Button
              disabled={busy}
              onClick={() => download("ai", versions.supplement)}
            >
              下载 AI 补充版 · {versions.supplement.format.toUpperCase()}
            </Button>
            {busy && <LoadingLine />}
          </div>
        </Popup>
      )}
    </>
  );
}
