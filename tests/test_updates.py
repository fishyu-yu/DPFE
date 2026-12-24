import hashlib
import io
import json
import tempfile
import unittest
from contextlib import chdir
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import call, patch

from deploy import updater

SHA = "a" * 64
IMAGE = "example-dppffe"
OLD = (IMAGE, "old-id", "b" * 64)


class Updates(unittest.TestCase):
    def setUp(self):
        self.enterContext(chdir(self.enterContext(tempfile.TemporaryDirectory())))
        self.enterContext(patch.object(updater, "status", {"state": "idle"}))
        self.enterContext(
            patch.object(
                updater.os,
                "uname",
                create=True,
                return_value=SimpleNamespace(machine="x86_64"),
            )
        )
        self.running = self.enterContext(
            patch.object(updater, "running", return_value=OLD)
        )
        self.github = self.enterContext(patch.object(updater, "github"))
        self.check = {"head_sha": SHA, "conclusion": "success"}
        self.github.side_effect = [{"sha": SHA}, {"workflow_runs": [self.check]}]
        self.run = self.enterContext(patch.object(updater, "run"))

    def test_daily_window_is_opt_in_and_fires_once(self):
        server = updater.UpdateServer(
            "test.sock", updater.Handler, bind_and_activate=False
        )
        self.addCleanup(server.server_close)
        with (
            patch.object(updater, "datetime") as clock,
            patch.object(updater, "handle") as request,
        ):
            clock.now.return_value = datetime(2026, 1, 1, 3, 15)
            server.service_actions()
            server.scheduled_at = "03:16"
            server.service_actions()
            request.assert_not_called()
            clock.now.return_value = datetime(2026, 1, 1, 3, 16)
            server.service_actions()
            server.service_actions()
            request.assert_called_once_with(b"update\n")
            clock.now.return_value = datetime(2026, 1, 2, 3, 16)
            server.service_actions()
            self.assertEqual(request.call_count, 2)

    def test_duplicate_and_unknown_requests(self):
        with patch.object(updater.threading, "Thread") as job:
            self.assertEqual(updater.handle(b"update main\n")["state"], "idle")
            self.assertEqual(updater.handle(b"update\n")["state"], "running")
            self.assertTrue(updater.handle(b"update\n")["busy"])
            job.assert_called_once_with(target=updater.update)

    def test_no_restart_when_current_or_unverified(self):
        self.running.return_value = (IMAGE, "current", SHA)
        updater.update()
        self.assertEqual(updater.status["state"], "latest")
        self.running.return_value = OLD
        self.check["conclusion"] = "failure"
        self.github.side_effect = [{"sha": SHA}, {"workflow_runs": [self.check]}]
        updater.update()
        self.assertEqual(updater.status["state"], "blocked")
        self.run.assert_not_called()

    def test_checks_digest_before_import(self):
        asset = {
            "name": "dppffe-amd64.tar.gz",
            "size": 4,
            "digest": "sha256:" + hashlib.sha256(b"good").hexdigest(),
        }
        self.github.side_effect = None
        self.github.return_value = {"assets": [asset]}
        with patch.object(
            updater.urllib.request,
            "urlopen",
            side_effect=[io.BytesIO(b"bad!"), io.BytesIO(b"good")],
        ):
            with self.assertRaises(ValueError):
                updater.download(SHA)
            self.run.assert_not_called()
            self.run.return_value = json.dumps(
                [
                    {
                        "Config": {"Labels": {updater.REVISION: SHA}},
                        "Architecture": "amd64",
                        "Id": "new-id",
                    }
                ]
            )
            self.assertEqual(updater.download(SHA), "new-id")

    def test_snapshot_and_rollback_on_unhealthy_image(self):
        def compose(*args):
            if args[0] == "cp":
                for name in ("study.db", "key"):
                    (Path(args[2]) / name).touch()

        with (
            patch.object(updater, "download", return_value="candidate"),
            patch.object(updater, "compose", side_effect=compose) as cmd,
            patch.object(
                updater, "launch", side_effect=[RuntimeError(), None]
            ) as launch,
            self.assertLogs(level="ERROR"),
        ):
            updater.update()
            self.assertEqual(cmd.call_args_list[0], call("stop", "dppffe"))
            self.assertEqual(cmd.call_args_list[1].args[0], "cp")
            self.assertEqual(
                launch.call_args_list, [call(IMAGE, "candidate"), call(IMAGE, "old-id")]
            )
            self.assertEqual(updater.status["state"], "failed")
