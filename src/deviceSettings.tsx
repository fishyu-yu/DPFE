import {
  observeShares,
  discardShared,
  type SharedItem,
} from "./platform/inbox";
import { setHaptics } from "./platform/haptics";
import { gateEnabled, setGate } from "./platform/biometrics";
import { observeWidget, updateWidget } from "./platform/widget";
import {
  askPushPermission,
  canPush,
  watchPush,
  deviceId,
  stopPush,
} from "./platform/push";
import { useEffect, useState } from "react";
import { currentServer, capabilities, offlineUser } from "./apiClient";
import { Button, Popup } from "./common";
import {
  api,
  useHome,
  go,
  notify,
  start,
  stat,
  today,
  type Home,
} from "./store";
import { planReminders } from "./platform/reminderPlan";
import {
  allowReminders,
  onReminder,
  permissionHint,
  readPreferences,
  replaceReminders,
  savePreferences,
  type Preferences,
} from "./platform/reminders";

function prefKey(user: string) {
  return `study:${currentServer()}:${user || "guest"}`;
}
function usePreferences(user: string) {
  const key = prefKey(user);
  const [prefs, set] = useState<Preferences>();
  useEffect(() => {
    let active = true;
    const load = () =>
      void readPreferences(key).then((value) => {
        if (active) set(value);
      });
    load();
    window.addEventListener("dpfe-preferences", load);
    return () => {
      active = false;
      window.removeEventListener("dpfe-preferences", load);
    };
  }, [key]);
  return prefs;
}

function summaryFor(h: Home) {
  const day = today();
  const exams = h.courses
    .map(({ id, name }) => ({ id, name, date: h.state.dates[id] }))
    .filter((e) => e.date >= day)
    .sort((a, b) => a.date.localeCompare(b.date));
  const summary = {
    loggedIn: !!h.user && !h.guest,
    day,
    goal: h.state.goal,
    done: h.state.days[day]?.n || 0,
    wrong: h.courses.reduce((n, c) => n + stat(c, h.state).wrong, 0),
    exam: exams[0]?.date || "",
  };
  return { summary, exams };
}

export function NativeRuntime() {
  const h = useHome();
  const prefs = usePreferences(h.user);
  useEffect(() => {
    if (prefs) setHaptics(prefs.haptics !== false);
  }, [prefs]);
  const [tick, bump] = useState(0);
  const [shared, setShared] = useState<SharedItem>();
  useEffect(() => observeShares(setShared), [h.user]);
  const { summary, exams } = summaryFor(h);
  const signature = JSON.stringify([summary, exams]);
  useEffect(() => observeWidget(go, () => bump((n) => n + 1)), []);
  useEffect(() => {
    if (!prefs) return;
    const localDay = new Date(
      Date.now() - new Date().getTimezoneOffset() * 60000,
    )
      .toISOString()
      .slice(0, 10);
    void updateWidget({ ...summary, day: localDay }, prefs.badge !== false);
  }, [signature, prefs?.badge, !!prefs, tick, h.pending]);
  useEffect(() => {
    const refresh = () => bump((n) => n + 1);
    document.addEventListener("visibilitychange", refresh);
    let day = today();
    const timer = setInterval(() => {
      if (day !== today()) {
        day = today();
        refresh();
      }
    }, 60000);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  useEffect(() => {
    if (!prefs) return;
    const timer = setTimeout(() => {
      const plan = prefs.reminders
        ? planReminders(summary, prefs.times, exams)
        : [];
      void replaceReminders(plan).catch(notify);
    }, 180);
    return () => clearTimeout(timer);
  }, [signature, prefs, tick]);
  useEffect(() => {
    if (!prefs?.push || h.guest || h.offline || !h.user || document.hidden)
      return;
    return watchPush(
      currentServer(),
      capabilities()?.push_platforms,
      async (body) => {
        if (offlineUser() === h.user) await api("push/register", body);
      },
      notify,
      go,
    );
  }, [prefs?.push, h.guest, h.offline, h.user, tick]);
  useEffect(
    () =>
      onReminder((path) => {
        if (path !== "practice") return go(path);
        const course =
          h.courses.find((c) => c.id === h.state.last && c.count) ||
          h.courses.find((c) => c.count);
        if (course) start(course);
        else go("courses");
      }),
    [h.user, h.courses, h.state.last],
  );
  if (
    !shared ||
    location.hash === "#/import" ||
    location.hash.startsWith("#/quiz/")
  )
    return null;
  return (
    <Popup title="收到分享内容" close={() => setShared(undefined)}>
      <p>
        收到一份{shared.image ? "图片" : "文本"}。打开导入页预览，不会自动上传。
        {h.local ? "请先登录后导入。" : ""}
      </p>
      <small>当前站点：{currentServer()}</small>
      <div className="row wrap">
        <Button
          variant="outline"
          onClick={() => {
            void discardShared(shared.id);
            setShared(undefined);
          }}
        >
          丢弃
        </Button>
        <Button
          disabled={h.offline}
          onClick={() => {
            setShared(undefined);
            go(h.local ? "login" : "import");
          }}
        >
          {h.local ? "前往登录" : h.offline ? "联网后导入" : "预览分享内容"}
        </Button>
      </div>
    </Popup>
  );
}

export function DeviceSettings() {
  const h = useHome();
  const prefs = usePreferences(h.user);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [protectedApp, protect] = useState(false);
  const scope = JSON.stringify([currentServer(), h.user]);
  useEffect(() => {
    if (!h.guest)
      void gateEnabled(scope)
        .then(protect)
        .catch(() => setError("无法读取解锁设置"));
  }, [scope, h.guest]);
  async function changeGate() {
    setBusy(true);
    setError("");
    try {
      await setGate(scope, !protectedApp);
      protect(!protectedApp);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!prefs) return null;
  const { times, reminders } = prefs;
  const supported =
    canPush(currentServer(), capabilities()?.push_platforms) &&
    !h.guest &&
    !!h.user;
  async function update(patch: Partial<Preferences>) {
    if (!prefs || busy) return;
    setBusy(true);
    setError("");
    try {
      if (patch.reminders && !(await allowReminders()))
        throw Error(permissionHint);
      if (patch.push && supported) await askPushPermission();
      if (patch.push === false && supported) {
        await api("push/unregister", await deviceId());
        await stopPush();
      }
      if (patch.reminders === false) await replaceReminders([]);
      await savePreferences(prefKey(h.user), { ...prefs, ...patch });
    } catch (e) {
      setError(e instanceof Error ? e.message : permissionHint);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="本机设置" className="deviceSettings">
      <div className="listRow">
        <div>
          学习提醒<small>仅本机定时，无需服务器推送</small>
        </div>
        <Button
          role="switch"
          aria-label="学习提醒"
          aria-checked={reminders}
          disabled={busy}
          variant="outline"
          onClick={() => update({ reminders: !reminders })}
        >
          {reminders ? "已开启" : "已关闭"}
        </Button>
      </div>
      {error && (
        <p className="no" role="alert">
          {error}
        </p>
      )}
      {reminders && (
        <>
          {times.map((time, index) => (
            <div className="listRow" key={index}>
              <label>
                提醒时间 {index + 1}
                <input
                  type="time"
                  value={time}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v && !times.includes(v))
                      void update({
                        times: times.map((t, i) => (i === index ? v : t)),
                      });
                  }}
                />
              </label>
              {times.length > 1 && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    update({ times: times.filter((t) => t !== time) })
                  }
                >
                  移除
                </Button>
              )}
            </div>
          ))}
          {times.length < 4 && (
            <Button
              variant="outline"
              onClick={() =>
                update({
                  times: [
                    ...times,
                    ["08:00", "12:30", "16:00", "21:00"].find(
                      (t) => !times.includes(t),
                    )!,
                  ],
                })
              }
            >
              添加时段
            </Button>
          )}
          <small>
            完成目标后暂停当天剩余学习提醒。在题库的练习设置中填写考试日期，考前
            30、7、3、1 天会按最早时段提醒。
          </small>
        </>
      )}
      <div className="listRow">
        <div>
          服务器通知
          <small>
            {h.guest
              ? "登录官方站正式账号后可用"
              : supported
                ? "导入完成、举报处理结果和站点公告"
                : "当前站点或安装包未启用推送，不影响本地提醒"}
          </small>
        </div>
        {supported && (
          <Button
            variant="outline"
            role="switch"
            aria-label="服务器通知"
            aria-checked={!!prefs.push}
            disabled={busy || h.offline}
            onClick={() => update({ push: !prefs.push })}
          >
            {prefs.push ? "已开启" : "已关闭"}
          </Button>
        )}
      </div>
      {!h.guest && (
        <div className="listRow">
          <div>
            待复习角标<small>显示错题数，需系统和启动器支持</small>
          </div>
          <Button
            variant="outline"
            role="switch"
            aria-label="待复习角标"
            disabled={busy}
            aria-checked={prefs.badge !== false}
            onClick={() => update({ badge: prefs.badge === false })}
          >
            {prefs.badge === false ? "已关闭" : "已开启"}
          </Button>
        </div>
      )}
      <div className="listRow">
        <div>
          答题震动<small>答对轻震，答错重震</small>
        </div>
        <Button
          role="switch"
          variant="outline"
          aria-label="答题震动"
          aria-checked={prefs.haptics !== false}
          disabled={busy}
          onClick={() => update({ haptics: prefs.haptics === false })}
        >
          {prefs.haptics === false ? "已关闭" : "已开启"}
        </Button>
      </div>
      {!h.guest && (
        <div className="listRow">
          <div>
            生物识别解锁
            <small>
              冷启动或后台超过 5 分钟后验证，失败可用原账号密码联网解锁。
            </small>
          </div>
          <Button
            role="switch"
            variant="outline"
            aria-label="生物识别解锁"
            aria-checked={protectedApp}
            disabled={busy}
            onClick={changeGate}
          >
            {protectedApp ? "已开启" : "已关闭"}
          </Button>
        </div>
      )}
    </section>
  );
}
