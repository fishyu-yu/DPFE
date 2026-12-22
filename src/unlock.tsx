import { useEffect, useRef, useState } from "react";
import { authenticate } from "./platform/biometrics";
import { currentServer, verifyPassword } from "./apiClient";
import { Button } from "./common";

export default function Unlock({ onSuccess }: { onSuccess: () => void }) {
  const [password, showPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  async function unlock(data?: FormData) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      if (data)
        await verifyPassword(
          String(data.get("name")),
          String(data.get("password")),
        );
      else await authenticate();
      onSuccess();
    } catch (e) {
      setError(e instanceof Error ? e.message : "验证失败，请重试");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void unlock();
  }, []);
  return (
    <section className="login" aria-label="解锁">
      <h1>解锁 DPFE</h1>
      {error && (
        <p role="alert" className="no">
          {error}
        </p>
      )}
      <Button disabled={busy} onClick={() => unlock()}>
        使用面容或指纹
      </Button>
      {!password ? (
        <Button
          disabled={busy}
          variant="outline"
          onClick={() => showPassword(true)}
        >
          使用账号密码
        </Button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void unlock(new FormData(e.currentTarget));
          }}
        >
          <small>联网验证原账号 · {currentServer()}</small>
          <label>
            用户名
            <input
              name="name"
              required
              autoCapitalize="none"
              autoComplete="username"
            />
          </label>
          <label>
            密码
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </label>
          <Button disabled={busy}>验证并解锁</Button>
        </form>
      )}
    </section>
  );
}
