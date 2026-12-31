import { questionPages } from "./reading";
import { CourseFiles } from "./CourseFiles";
import { ExamMaterial } from "./english";
import { TagEditor } from "./topics";
import { questionParts } from "./questionParts";
import {
  observeShares,
  discardShared,
  sharedImage,
  type SharedItem,
} from "./platform/inbox";
import { currentServer } from "./apiClient";
import { native } from "./platform/storage";
import { Fragment, useEffect, useMemo, useState } from "react";
import {
  FileUp,
  Plus,
  Trash2,
  Pencil,
  Check,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Dropzone } from "./components/ui/dropzone";
import {
  TableProvider,
  TableBody,
  TableRow,
  TableCell,
  type ColumnDef,
} from "./components/ui/data-table";
import {
  Button,
  Popup,
  Empty,
  Wait,
  LoadingLine,
  useFull,
  PreferenceInput,
} from "./common";
import {
  ImportHistory,
  type ImportJob,
  type AnswerDraft,
} from "./importHistory";
import {
  api,
  useHome,
  go,
  notify,
  refresh,
  start,
  kinds,
  type Q,
  type Full,
} from "./store";
const blank = (): Q => ({
  id: "tmp" + Math.random().toString(36).slice(2),
  stem: "",
  chapter: "综合练习",
  level: "基础",
  kind: kinds[0],
  options: ["", ""],
  answer: "",
  source: "手动确认",
  explanation: "",
  pitfall: "",
});
const previewFence = /^```(?:java|jsp)?\n([\s\S]+?)\n```$/m;
function Editor({
  item,
  shared,
  apply,
  close,
}: {
  item: Q;
  shared: boolean;
  apply: (q: Q) => void;
  close: () => void;
}) {
  const [q, Qset] = useState(() => questionParts(item));
  function update(p: Partial<Q>) {
    Qset({ ...q, ...p });
  }
  return (
    <Popup wide title={item.stem ? "校对题目" : "添加题目"} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          let answer = q.answer.trim();
          let options =
            q.kind === "判断题"
              ? ["正确", "错误"]
              : kinds.slice(0, 2).includes(q.kind)
                ? q.options.map((x) => x.trim()).filter(Boolean)
                : [];
          if (kinds.slice(0, 2).includes(q.kind) && options.length < 2)
            return notify("至少添加两个选项");
          if (options.length && answer && !/^[a-hA-H]+$/.test(answer))
            return notify("选择题答案请填选项字母，例如 AC");
          apply({
            ...q,
            answer: options.length ? answer.toUpperCase() : answer,
            options,
            source: !answer
              ? "待补充"
              : answer === item.answer
                ? item.source
                : "手动确认",
          });
          close();
        }}
      >
        <label>
          材料题组（留空自动匹配，填 - 保持独立）
          <input
            value={q.groupId || ""}
            onChange={(e) => update({ groupId: e.target.value })}
          />
        </label>
        <div className="cols">
          <label>
            科目
            <select
              value={q.subject || ""}
              onChange={(e) => update({ subject: e.target.value })}
            >
              <option value="">未指定</option>
              <option>政治</option>
              <option>英语</option>
            </select>
          </label>
          <label>
            难度
            <input
              type="number"
              min={1}
              max={5}
              value={q.difficulty ?? 3}
              onChange={(e) => update({ difficulty: +e.target.value })}
            />
          </label>
          <label>
            年份
            <input
              type="number"
              min={1900}
              max={2200}
              value={q.year || ""}
              onChange={(e) => update({ year: +e.target.value || undefined })}
            />
          </label>
          <label>
            来源
            <select
              value={q.origin || "自编"}
              onChange={(e) => update({ origin: e.target.value })}
            >
              {["自编", "真题", "模拟", "AI 生成"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            解析来源
            <input
              value={q.explanationSource || ""}
              onChange={(e) => update({ explanationSource: e.target.value })}
            />
          </label>
        </div>
        <TagEditor tags={q.tags} change={(tags) => update({ tags })} />
        <div className="cols">
          <label>
            题型
            <select
              value={q.kind}
              onChange={(e) => update({ kind: e.target.value })}
            >
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            章节
            <input
              value={q.chapter}
              onChange={(e) => update({ chapter: e.target.value })}
            />
          </label>
        </div>
        <label>
          题干
          <textarea
            required
            rows={previewFence.test(q.stem) ? 8 : undefined}
            value={q.stem}
            onChange={(e) => update({ stem: e.target.value })}
          />
        </label>
        {previewFence.test(q.stem) && (
          <button
            type="button"
            className="text-sm"
            onClick={() => update({ stem: q.stem.replace(previewFence, "$1") })}
          >
            移除代码围栏
          </button>
        )}
        <label>
          作答说明（可选）
          <textarea
            rows={2}
            maxLength={4000}
            value={q.directions || ""}
            onChange={(e) => update({ directions: e.target.value })}
          />
        </label>
        <label>
          {q.chapter.includes("听力")
            ? "听力原文（用于朗读）"
            : shared && q.groupId === item.groupId
              ? q.kind === "计算题"
                ? "题组材料（修改将应用到整组）"
                : "阅读原文（修改将应用到整组）"
              : "题目材料（可选，仅修改本题）"}
          <textarea
            rows={4}
            maxLength={24000}
            value={q.material || ""}
            onChange={(e) => update({ material: e.target.value })}
          />
        </label>
        {kinds.slice(0, 2).includes(q.kind) && (
          <label>
            选项（每行一个，最多 8 个，不用写字母）
            <textarea
              rows={4}
              value={q.options.join("\n")}
              onChange={(e) => update({ options: e.target.value.split("\n") })}
            />
          </label>
        )}
        <label>
          答案
          {q.kind === "判断题"
            ? "（A 正确，B 错误）"
            : kinds.slice(0, 2).includes(q.kind)
              ? "（填选项字母）"
              : ""}
          <textarea
            rows={2}
            value={q.answer}
            onChange={(e) => update({ answer: e.target.value })}
          />
        </label>
        {q.kind === "编程题" && (
          <div className="cols">
            <label>
              标准输入
              <textarea
                className="code"
                maxLength={2000}
                value={q.stdin ?? ""}
                onChange={(e) => update({ stdin: e.target.value })}
              />
            </label>
            <label>
              预期输出
              <textarea
                className="code"
                maxLength={4000}
                placeholder="按运行结果判分，不填参考源码"
                value={q.expected ?? ""}
                onChange={(e) => update({ expected: e.target.value })}
              />
            </label>
          </div>
        )}
        <label>
          解析
          <textarea
            value={q.explanation}
            onChange={(e) => update({ explanation: e.target.value })}
          />
        </label>
        <label>
          易错点
          <input
            value={q.pitfall}
            onChange={(e) => update({ pitfall: e.target.value })}
          />
        </label>
        <Button>确认题目</Button>
      </form>
    </Popup>
  );
}
export default function Bank({
  id,
  manage = false,
  adminMode = false,
}: {
  id?: string;
  manage?: boolean;
  adminMode?: boolean;
}) {
  return id ? (
    <Existing id={id} manage={manage} adminMode={adminMode} />
  ) : (
    <Workspace adminMode={adminMode} />
  );
}
function Existing({
  id,
  manage,
  adminMode,
}: {
  id: string;
  manage: boolean;
  adminMode: boolean;
}) {
  const { course, error } = useFull(id, adminMode);
  return course?.mine ? (
    <Workspace c={course} manage={manage} adminMode={adminMode} />
  ) : (
    <Wait error={course ? "该题库仅创建者可编辑" : error} />
  );
}
function Workspace({
  c,
  manage,
  adminMode,
}: {
  c?: Full;
  manage?: boolean;
  adminMode?: boolean;
}) {
  const prefix = adminMode ? "admin/bank/" : "course/";
  const { ai, guest, officialMode } = useHome(),
    [official, Official] = useState(c?.ownership === "official"),
    [name, N] = useState(c?.name || ""),
    [desc, D] = useState(c?.description || ""),
    [pub, Pub] = useState(c?.public ?? !!adminMode),
    [qs, set] = useState<Q[]>(c?.questions || []),
    [importIds, setImports] = useState<string[]>([]),
    [text, T] = useState(""),
    [item, I] = useState<Q>(),
    [busy, B] = useState(""),
    [search, S] = useState(""),
    [page, P] = useState(0),
    [upload, U] = useState(!manage),
    [submitted, submit] = useState<ImportJob>(),
    [aiRead, A] = useState(false),
    [err, E] = useState("");
  const [shared, setShared] = useState<SharedItem>();
  useEffect(() => {
    if (native && !adminMode && !c) return observeShares(setShared);
  }, [c, adminMode]);
  async function consumeShared(use: boolean) {
    if (!shared) return;
    try {
      if (use && shared.text) {
        T([text, shared.text].filter(Boolean).join("\n"));
        U(true);
      } else if (use && shared.image) {
        if (!(await read(sharedImage(shared), true))) return;
      }
      await discardShared(shared.id);
      setShared(undefined);
    } catch (e) {
      fail(e);
    }
  }
  const pages = useMemo(() => questionPages(qs), [qs]);
  const editingGroup = new Set(
    item && pages.find((page) => page.includes(item)),
  );
  const missing = qs.filter((q) => !q.answer).length;
  function fail(e: unknown) {
    E(e instanceof Error ? e.message : "操作失败，请检查内容");
    notify(e);
  }
  async function photo(camera: boolean) {
    try {
      const { pickPhoto } = await import("./platform/camera");
      const file = await pickPhoto(camera);
      if (file) await read(file);
    } catch (error) {
      fail(error);
    }
  }
  async function read(f?: File, useAI = aiRead) {
    E("");
    if (
      f &&
      (/^image\/(jpeg|png)$/.test(f.type) || /\.(jpe?g|png)$/i.test(f.name))
    ) {
      if (!useAI || !ai.ready || (guest && ai.shared)) {
        E("图片导入需要配置视觉模型并勾选 AI 识别。");
        return false;
      }
      if (f.size > 3_000_000) {
        E("图片须在 3 MB 以内，请先裁剪");
        return false;
      }
      if (
        !confirm(
          "将把整张图片发给当前站点和配置的 AI 服务识别，请确认不含敏感信息。",
        )
      )
        return false;
    }
    B("正在上传，请先不要关闭页面…");
    try {
      const form = new FormData();
      form.set("file", f || new File([text], "paste.txt"));
      const job = await api<ImportJob>(`imports?ai=${useAI}`, form);
      submit(job);
      if (!f) T("");
      notify("上传完成，可稍后在导入记录中查看结果");
      return true;
    } catch (e) {
      fail(e);
    } finally {
      B("");
    }
  }
  function append(job: ImportJob, rows: Q[], draft?: AnswerDraft) {
    if (draft) {
      const restore = !c && !qs.length;
      const originals = new Map(draft.questions.map((q) => [q.id, q]));
      const patches = new Map(rows.map((q) => [q.id, q]));
      // The server assigns new IDs when an imported draft is first saved.
      const savedCopy =
        c &&
        name === draft.name &&
        qs.length === draft.questions.length &&
        qs.every(
          (q, i) => q.stem === draft.questions[i].stem && !originals.has(q.id),
        );
      let applied = 0;
      const next = (restore ? draft.questions : qs).map((q, i) => {
        const original = savedCopy ? draft.questions[i] : originals.get(q.id);
        const patch = original && patches.get(original.id);
        if (
          !original ||
          !patch ||
          q.stem !== original.stem ||
          q.kind !== original.kind ||
          (q.material || "") !== (original.material || "") ||
          (q.directions || "") !== (original.directions || "") ||
          (q.stdin || "") !== original.stdin ||
          (q.expected || "") !== original.expected ||
          JSON.stringify(q.options) !== JSON.stringify(original.options) ||
          q.answer !== original.answer ||
          q.explanation !== original.explanation ||
          q.pitfall !== original.pitfall
        )
          return q;
        applied++;
        return { ...q, ...patch, id: q.id };
      });
      if (restore) {
        setImports(draft.importIds || []);
        if (!name) N(draft.name);
        if (!desc) D(draft.description);
        U(false);
      } else if (!applied)
        throw Error("没有可合并的未修改题目。可在空白导入页恢复任务草稿。");
      set(next);
      notify(
        `已补充 ${applied} 题，跳过 ${rows.length - applied} 题，请核对后保存`,
      );
      return;
    }
    if (!rows.length) throw Error("没有可预览的题目");
    if (rows.length + qs.length > 20000)
      throw Error("题库最多 20000 题，请分开保存");
    N(
      (prev) =>
        prev ||
        (job.filename === "paste.txt"
          ? "期末复习"
          : job.filename.replace(/\.[^.]+$/, "").slice(0, 64)),
    );
    set((prev) => [...prev, ...rows]);
    if (job.hasOriginal) setImports((ids) => [...new Set([...ids, job.id])]);
    S("");
    P(Math.floor(pages.length / 20));
    U(false);
    notify(`已加入 ${questionPages(rows).length} 题，请校对后保存`);
  }
  async function save() {
    E("");
    B("保存中…");
    try {
      const cid = await api<string>(prefix + (c?.id || "new"), {
        name: name.trim(),
        description: desc,
        public: pub,
        official,
        rev: c?.rev || 0,
        importIds,
        questions: qs,
      });
      await refresh();
      go(adminMode ? "admin/banks" : "setup/" + cid);
      notify("已保存题库");
    } catch (e) {
      fail(e);
    } finally {
      B("");
    }
  }
  async function remove() {
    if (
      c &&
      confirm(
        adminMode && c.builtIn
          ? "永久删除该内置题库及其中所有题目？删除后不会在重启时恢复。"
          : "删除整个题库和其中的所有题目？其他人也将无法再练习。",
      )
    ) {
      await api(prefix + c.id, undefined, "DELETE");
      await refresh();
      go(adminMode ? "admin/banks" : "courses");
    }
  }
  async function complete() {
    const pending = qs.filter((q) => !q.answer || !q.explanation);
    if (
      !pending.length ||
      !confirm(
        `草稿将上传到本站，后台会向已配置的 AI 发送 ${pending.length} 道缺答案或解析的题目，可能产生费用。继续？`,
      )
    )
      return;
    B("正在提交后台任务…");
    E("");
    try {
      const job = await api<ImportJob>("imports/answers", {
        importIds,
        name,
        description: desc,
        questions: qs,
      });
      submit(job);
      notify("已在后台补全，可离开页面，稍后在导入记录中应用结果");
    } catch (e) {
      fail(e);
    } finally {
      B("");
    }
  }
  const columns = useMemo<ColumnDef<Q>[]>(
    () => [
      {
        id: "stem",
        cell: ({ row: { original: q } }) => (
          <button className="bankstem" onClick={() => I(q)}>
            <small>
              {previewFence.test(q.stem) && "代码围栏 · "}
              {q.kind} · {q.chapter} ·{" "}
              {q.source === "AI 生成" || q.ai_explanation
                ? "AI 生成，仅供参考"
                : q.source}
            </small>
            <b>{q.stem}</b>
            <small>答案：{q.answer || "待补充"}</small>
          </button>
        ),
      },
      {
        id: "edit",
        cell: ({ row: { original: q } }) => (
          <div className="row justify-end">
            <Button
              variant="outline"
              size="icon"
              title="编辑"
              onClick={() => I(q)}
            >
              <Pencil />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="no"
              title="移除"
              onClick={() => {
                if (confirm("从当前草稿移除此题？"))
                  set((a) => a.filter((x) => x.id !== q.id));
              }}
            >
              <Trash2 />
            </Button>
          </div>
        ),
      },
    ],
    [],
  );
  const result = pages.filter((page) =>
      page.some((q) =>
        (
          q.stem +
          q.chapter +
          q.kind +
          (q.material || "") +
          (q.directions || "")
        ).includes(search),
      ),
    ),
    p = Math.min(page, Math.max(0, Math.ceil(result.length / 20) - 1));
  const shown = result.slice(p * 20, p * 20 + 20);
  const headers = new Map(
    shown
      .filter((page) => page.length > 1)
      .map((page) => [page[0], page.length]),
  );
  return (
    <>
      <div className="pageHead">
        <h1>{manage ? "管理题库" : "导入题库"}</h1>
        {c && !adminMode && <CourseFiles id={c.id} />}
        {adminMode ? (
          <Button variant="outline" onClick={() => go("admin/banks")}>
            返回后台
          </Button>
        ) : (
          c && (
            <Button variant="outline" onClick={() => go("setup/" + c.id)}>
              返回题库
            </Button>
          )
        )}
      </div>
      <div className="settingsBlock">
        <label>
          题库名称
          <input
            placeholder="例如：线性代数"
            maxLength={64}
            value={name}
            onChange={(e) => N(e.target.value)}
          />
        </label>
        <ImportHistory
          submitted={submitted}
          busy={!!busy}
          append={append}
          importIds={importIds}
        />
        {shared && (
          <section
            aria-label="分享内容预览"
            className="grid gap-3 border-b pb-4"
          >
            <h2>分享内容预览</h2>
            {shared.image ? (
              <img
                src={`data:${shared.type};base64,${shared.image}`}
                className="max-h-60 max-w-full object-contain"
                alt="分享的题目"
              />
            ) : (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
                {shared.text}
              </pre>
            )}
            <small>
              当前站点：{currentServer()}。
              {shared.image
                ? "图片识别需要配置支持视觉的 AI。"
                : "加入文本框后可修改，点识别题目才会上传。"}
            </small>
            <div className="row wrap">
              <Button
                disabled={!!busy}
                variant="outline"
                onClick={() => consumeShared(false)}
              >
                丢弃
              </Button>
              <Button
                disabled={
                  !!busy ||
                  (!!shared.image && (!ai.ready || (guest && ai.shared)))
                }
                onClick={() => consumeShared(true)}
              >
                {shared.image ? "确认并识别图片" : "加入文本框"}
              </Button>
            </div>
          </section>
        )}
        {upload && (
          <>
            <label className="row">
              <input
                type="checkbox"
                checked={aiRead}
                disabled={!ai.ready || (guest && ai.shared)}
                onChange={(e) => A(e.target.checked)}
              />{" "}
              AI 识别
              {guest && ai.shared
                ? "（需个人接口）"
                : !ai.ready
                  ? "（需配置）"
                  : ""}
            </label>
            <small>
              上传完成后可关闭页面，回来从「导入记录」加入预览。
              {aiRead
                ? "文档文字或整张图片会分段发给已配置的 AI，可能产生费用。CSV、XLSX 和 JSON 只用规则识别。"
                : "当前仅在本站识别，不发送给 AI。"}
            </small>
            <small>
              英语试卷请保留阅读、完形、语法、翻译、写作或听力标题及题号。听力原文可在题目前用
              Transcript: 标注，也可在练习时选择本机录音。
            </small>
            <Dropzone
              className="drop"
              maxSize={8000000}
              disabled={!!busy}
              onDrop={(files) => read(files[0])}
              onError={() => E("请一次选择一个 8 MB 以内的文件")}
            >
              <FileUp />
              <b>点按选择文件，或拖到这里</b>
              <small>
                DOC、DOCX、文字 PDF、CSV、XLSX、TXT、MD、JSON · 最大 8 MB
                {aiRead && "；JPG、PNG · 最大 3 MB"}
              </small>
            </Dropzone>
            {native && aiRead && ai.ready && !(guest && ai.shared) && (
              <div className="row wrap">
                <Button
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => photo(true)}
                >
                  拍照识题
                </Button>
                <Button
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => photo(false)}
                >
                  从相册选择
                </Button>
              </div>
            )}
            <label>
              或粘贴题目
              <textarea
                disabled={!!busy}
                rows={6}
                value={text}
                onChange={(e) => T(e.target.value)}
                placeholder={
                  "1. 栈的出入原则是什么？\nA. 先进先出\nB. 后进先出\n答案：B\n解析：最后入栈的元素最先出栈。"
                }
              />
            </label>
            <div className="row wrap">
              <Button disabled={!text.trim() || !!busy} onClick={() => read()}>
                识别题目
              </Button>
            </div>
            <small>
              每次最多 500 题，JSON 最多 20000
              题。表格首行用「题目、题型、A、B、答案、解析、章节」。
              图片导入请先勾选 AI 识别并使用视觉模型。AI 补全的选项会标记为「AI
              生成」，请核对后保存。
            </small>
          </>
        )}
        {busy && (
          <div className="row" role="status">
            <LoadingLine />
            {busy}
          </div>
        )}
        {err && (
          <p role="alert" className="no">
            {err}
          </p>
        )}
        <fieldset disabled={!!busy} className="settingsBlock">
          <div className="row wrap">
            <Button variant="outline" onClick={() => I(blank())}>
              <Plus />
              手动添加
            </Button>
            {!upload && (
              <Button variant="outline" onClick={() => U(true)}>
                追加导入
              </Button>
            )}
            {!!qs.length &&
              qs.some((q) => !q.answer || !q.explanation) &&
              ai.ready &&
              !(guest && ai.shared) && (
                <Button variant="outline" onClick={complete}>
                  AI 补充缺项
                </Button>
              )}
          </div>
          {!!qs.length && (
            <>
              <h2>预览 · {pages.length} 题</h2>
              <small>
                {pages.length !== qs.length && "按小题统计，"}
                {qs.length - missing} 题有答案，{missing}{" "}
                题待补充。点击题目校对，保存后生效。
              </small>
              <input
                placeholder="按题干、题型、章节搜索"
                value={search}
                onChange={(e) => {
                  S(e.target.value);
                  P(0);
                }}
              />
              <TableProvider
                data={shown.flat()}
                columns={columns}
                className="bankTable"
              >
                <TableBody>
                  {({ row }) => {
                    const first = row.original as Q;
                    const count = headers.get(first);
                    return (
                      <Fragment key={first.id}>
                        {count && (
                          <tr className="readingPreview">
                            <td colSpan={2}>
                              <strong>
                                {first.chapter} · {count} 小题
                              </strong>
                              <ExamMaterial q={first} />
                            </td>
                          </tr>
                        )}
                        <TableRow row={row}>
                          {({ cell }) => (
                            <TableCell key={cell.id} cell={cell} />
                          )}
                        </TableRow>
                      </Fragment>
                    );
                  }}
                </TableBody>
              </TableProvider>
              {result.length > 20 && (
                <div className="row">
                  <Button
                    variant="outline"
                    onClick={() => P(p - 1)}
                    disabled={p === 0}
                  >
                    <ChevronLeft />
                  </Button>
                  {p + 1} / {Math.ceil(result.length / 20)}
                  <Button
                    variant="outline"
                    onClick={() => P(p + 1)}
                    disabled={(p + 1) * 20 >= result.length}
                  >
                    <ChevronRight />
                  </Button>
                </div>
              )}
            </>
          )}
          <label>
            题库简介
            <input
              value={desc}
              maxLength={240}
              onChange={(e) => D(e.target.value)}
              placeholder="选填"
            />
          </label>
          {adminMode && officialMode && !c && (
            <label className="row">
              <PreferenceInput
                checked={official}
                onChange={(e) => Official(e.target.checked)}
              />
              官方题库（在线练习，可下载文件）
            </label>
          )}
          {!official &&
            !guest &&
            !c?.packSource &&
            (adminMode || !c?.builtIn) && (
              <label className="row">
                <PreferenceInput
                  checked={pub}
                  onChange={(e) => Pub(e.target.checked)}
                />
                发布到题库广场（开启游客刷题时，题目、答案和解析无需登录即可查看）
              </label>
            )}
          {importIds.length > 0 && (
            <small>
              保存后，{importIds.length}{" "}
              份完整原件（含粘贴文本和预览中移除的内容）将随题库保留，所有可练习者均可下载。删除账号不会删除原件，请先核对隐私和授权。
            </small>
          )}
          <div className="row wrap">
            <Button
              disabled={!name.trim() || (!c && !qs.length) || !!busy}
              onClick={save}
            >
              <Check />
              保存题库
            </Button>
            {c && (adminMode || !c.builtIn) && (
              <Button
                variant="outline"
                className="no"
                onClick={() => remove().catch(fail)}
              >
                删除题库
              </Button>
            )}
          </div>
        </fieldset>
      </div>
      {item && (
        <Editor
          item={item}
          shared={editingGroup.size > 1}
          close={() => I(undefined)}
          apply={(q) =>
            set(
              qs.includes(item)
                ? qs.map((x) => {
                    if (x === item) return q;
                    if (
                      editingGroup.has(x) &&
                      item.groupId === q.groupId &&
                      item.material !== q.material
                    )
                      return { ...x, material: q.material };
                    return x;
                  })
                : [...qs, q],
            )
          }
        />
      )}
    </>
  );
}
