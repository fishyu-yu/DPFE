import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.script = self.root / "scripts/install-backend.sh"
        self.script.parent.mkdir()
        shutil.copyfile("scripts/install-backend.sh", self.script)
        shutil.copyfile("scripts/install.sh", self.root / "scripts/install.sh")
        shutil.copyfile("compose.yaml", self.root / "compose.yaml")
        self.config = self.root / ".env"
        self.calls = self.root / "calls"
        self.stub(
            "docker",
            'echo "docker $*" >> calls\n'
            '[ -z "${PORT-}${WEB_ALLOWED_ORIGINS-}${ADMIN_PASSWORD-}${BUILD_TARGET-}" ] || exit 1\n'
            'if [ "$*" = "compose ps -a -q dppffe" ]; then echo "${CONTAINER-}"; fi\n'
            'if [ "$*" = "volume ls -q" ]; then echo "${VOLUME-}"; fi\n'
            '[ "$*" != "${FAIL_CMD-}" ]',
        )
        self.stub(
            "curl",
            'echo "curl $*" >> calls\n'
            '[ -z "${FAIL_HEALTH-}" ] || exit 1\n'
            "echo '{\"ok\":true}'",
        )

    def stub(self, name, body):
        path = self.root / name
        path.write_text("#!/bin/sh\n" + body + "\n")
        path.chmod(0o755)

    def install(self, *args, success=True, **env):
        result = subprocess.run(
            ["sh", self.script, *args],
            env={"PATH": f"{self.root}:{os.environ.get('PATH', os.defpath)}", **env},
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode == 0, success)
        if not success:
            self.assertIn("docker compose logs", result.stderr)
        return result.stdout + result.stderr

    def test_unified_installer_modes_and_frontend_output(self):
        integrated = subprocess.run(
            ["sh", self.root / "scripts/install.sh", "--dry-run"],
            env={"PATH": f"{self.root}:{os.environ.get('PATH', os.defpath)}"},
            capture_output=True,
            text=True,
        )
        self.assertEqual(integrated.returncode, 0)
        self.assertIn("部署模式：integrated", integrated.stdout)
        self.assertIn("BUILD_TARGET=full", integrated.stdout)
        backend = self.install(
            "--mode", "backend", "--frontend-origin", "https://web.example"
        )
        self.assertIn("部署模式：backend", backend)
        self.assertIn("WEB_FRONTEND_ORIGIN=https://web.example", backend)
        self.assertIn("VITE_API_BASE_URL=https://api.example.org", backend)

    def test_preview_and_input_validation(self):
        preview = self.install(
            "--dry-run", PORT="18010", WEB_ALLOWED_ORIGINS="https://web.example"
        )
        self.assertIn("ADMIN_PASSWORD=********", preview)
        self.assertIn("WEB_ALLOWED_ORIGINS=https://web.example", preview)
        self.assertIn("127.0.0.1:18010/api/health", preview)
        for port in ["0", "65536", "-5", "8010\nOTHER=1"]:
            self.install("--port", port, success=False)
        for origin in ["*", "https://web.example/", "https://web.example\nOTHER=1"]:
            self.install(WEB_ALLOWED_ORIGINS=origin, success=False)
        self.assertFalse(self.config.exists())
        self.assertFalse(self.calls.exists())

    def test_new_install_and_rerun(self):
        origins = "https://web.example,https://exam.example:8443"
        output = self.install(
            "--port",
            "18010",
            "--web-allowed-origins",
            origins,
            PORT="18011",
            BUILD_TARGET="full",
            ADMIN_PASSWORD="ignored",
        )
        first = self.config.read_text()
        values = dict(line.split("=", 1) for line in first.splitlines())
        if os.name != "nt":
            self.assertEqual(self.config.stat().st_mode & 0o777, 0o600)
        self.assertEqual(values["BUILD_TARGET"], "service")
        self.assertEqual(values["COOKIE_SECURE"], "1")
        self.assertEqual(values["WEB_ALLOWED_ORIGINS"], origins)
        self.assertEqual(values["PORT"], "18010")
        password = values["ADMIN_PASSWORD"]
        self.assertTrue(len(password) == 48 and int(password, 16) > 0)
        self.assertEqual(output.count(password), 1)
        self.assertIn("VITE_API_BASE_URL=https://api.example.org", output)
        for args in [("--dry-run",), ("--port", "19999")]:
            output = self.install(*args, WEB_ALLOWED_ORIGINS="https://other.example")
            self.assertNotIn(password, output)
            self.assertTrue(self.config.read_text() == first)
        calls = self.calls.read_text()
        self.assertEqual(calls.count("docker compose up -d --build --wait"), 2)
        self.assertEqual(calls.count("127.0.0.1:18010/api/health"), 2)
        self.assertNotIn("down", calls)

    def test_append_only_and_protect_full(self):
        original = (
            'PORT="18020" # existing\nVOLUME_NAME=custom\nADMIN_PASSWORD=preserved'
        )
        self.config.write_text(original)
        self.assertNotIn("preserved", self.install("--dry-run"))
        self.assertEqual(self.config.read_text(), original)
        self.install(PORT="8011")
        self.install()
        self.assertEqual(self.config.read_text(), original + "\nBUILD_TARGET=service\n")
        self.assertEqual(self.calls.read_text().count(":18020/api/health"), 2)
        self.calls.unlink()
        full = 'export BUILD_TARGET="full"\n'
        self.config.write_text(full)
        self.install(success=False)
        self.assertEqual(self.config.read_text(), full)
        self.assertFalse(self.calls.exists())

    def test_failures_preserve_config_and_hide_password(self):
        self.install(FAIL_CMD="compose version", success=False)
        self.install(CONTAINER="existing", success=False)
        self.install(VOLUME="dpfe-backend-study", success=False)
        self.assertNotIn("compose up", self.calls.read_text())
        self.assertFalse(self.config.exists())
        failure = self.install(FAIL_CMD="compose up -d --build --wait", success=False)
        original = self.config.read_text()
        password = original.split("ADMIN_PASSWORD=")[1].splitlines()[0]
        self.assertNotIn(password, failure)
        self.assertNotIn(password, self.install(FAIL_HEALTH="1", success=False))
        self.assertTrue(self.config.read_text() == original)
