import importlib.util
import json
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from registration import verified

from backend import official_packs, study


class PackTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        credentials = dict(name="pack-admin", password=secrets.token_urlsafe(24))
        with patch.dict(
            "os.environ",
            DATA_DIR=str(self.root),
            ADMIN_USER=credentials["name"],
            ADMIN_PASSWORD=credentials["password"],
            COOKIE_SECURE="0",
            ALLOW_GUEST="1",
        ):
            spec = importlib.util.spec_from_file_location(
                "backend._pack_test", Path(official_packs.__file__).with_name("main.py")
            )
            self.site = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(self.site)
        self.admin, self.student, self.visitor = [
            self.enterContext(TestClient(self.site.app, headers={"x-study": "1"}))
            for _ in range(3)
        ]
        self.admin.post("/api/auth/login", json=credentials).raise_for_status()
        self.student.post(
            "/api/auth/register",
            json=verified(
                self.site, dict(name="pack-student", password=secrets.token_urlsafe(24))
            ),
        ).raise_for_status()
        self.example = self.admin.get("/api/admin/packs").json()[0]
        self.pack = self.example["id"]
        self.base = "/api/packs/" + self.pack
        self.manage = "/api/admin/packs/" + self.pack
        self.source = "/api/admin/bank/" + self.example["source"]
        self.release = dict(
            pack=self.pack,
            source=self.example["source"],
            name="英语自编示例 · 修订",
            tags=["英语", "阅读"],
            description="自编示例",
            version=2,
            enabled=True,
            notes="修订一题、增加一题、移除一题",
        )

    def home(self):
        return self.student.get("/api/home").json()

    def download(self, version):
        result = self.student.get(self.base + f"/download?version={version}")
        result.raise_for_status()
        return result.json()

    def install(self, bank, revision=None):
        home = self.home()
        return self.student.post(
            self.base + "/install",
            json=dict(
                user=home["user"],
                revision=home["version"] if revision is None else revision,
                version=bank["rev"],
                course=bank["id"],
            ),
        )

    def test_access_switch_and_audit(self):
        for path in ("/api/square", "/api/packs", self.base + "/download?version=1"):
            self.assertEqual(self.visitor.get(path).status_code, 401)
        self.assertNotIn("officialPacks", self.visitor.get("/api/home").json())
        self.visitor.post("/api/demo").raise_for_status()
        self.assertEqual(self.visitor.get("/api/packs").status_code, 200)
        self.assertEqual(self.student.get("/api/admin/packs").status_code, 403)
        selection = dict(version=1, enabled=False)
        for path, body in [
            ("/api/admin/packs/publish", self.release),
            (self.manage + "/select", selection),
            (self.manage + "/metadata", self.release),
        ]:
            self.assertEqual(self.student.post(path, json=body).status_code, 403)
        bank = self.download(1)
        self.assertEqual(bank["code"], "")
        self.assertFalse(bank["mine"] or bank["public"])
        self.assertNotIn(bank["id"], self.student.get("/api/square").text)
        self.assertNotIn(bank["id"], self.student.get("/api/home").text)
        self.assertEqual(self.student.get("/api/course/" + bank["id"]).status_code, 404)
        self.assertEqual(
            self.student.post("/api/join", json={"id": bank["id"]}).status_code, 404
        )
        self.assertEqual(
            self.admin.delete("/api/admin/bank/" + bank["id"]).status_code, 404
        )
        self.admin.post(self.manage + "/select", json=selection).raise_for_status()
        self.assertEqual(self.student.get("/api/packs").json(), [])
        self.assertEqual(
            self.student.get(self.base + "/download?version=1").status_code, 404
        )
        self.assertEqual(self.install(bank).status_code, 404)
        self.admin.post(
            self.manage + "/select", json=dict(version=1, enabled=True)
        ).raise_for_status()
        self.install(bank).raise_for_status()
        policy = dict(quota=10, registration=True, shared_ai=True)
        self.admin.post(
            "/api/admin/settings", json=dict(policy, official_packs=False)
        ).raise_for_status()
        self.admin.post("/api/admin/settings", json=policy).raise_for_status()
        self.assertFalse(self.home()["officialPacks"])
        self.assertEqual(self.student.get("/api/packs").status_code, 404)
        self.assertEqual(
            self.student.get(self.base + "/download?version=1").status_code, 404
        )
        self.assertEqual(self.install(bank).status_code, 404)
        self.assertEqual(self.student.get("/api/course/" + bank["id"]).json(), bank)
        self.assertTrue(self.admin.get("/api/admin/packs").is_success)
        metadata = dict(
            name="改名", version=1, description="说明", notes="更新说明", tags=["示例"]
        )
        self.admin.post(self.manage + "/metadata", json=metadata).raise_for_status()
        self.admin.post(
            "/api/admin/settings", json=dict(policy, official_packs=True)
        ).raise_for_status()
        self.assertEqual(self.student.get("/api/packs").json()[0]["notes"], "更新说明")
        edited = self.download(1)
        self.assertEqual((edited["name"], edited["description"]), ("改名", "说明"))
        self.assertEqual(edited["questions"], bank["questions"])
        actions = {
            row["action"]
            for row in self.admin.get("/api/audit/logs").json()
            if row["target"] == self.pack + "/v1"
        }
        self.assertEqual(actions, {"pack.edit", "pack.list", "pack.unlist"})

    def test_update_rollback_archive_retry_and_practice(self):
        original = self.download(1)
        self.install(original).raise_for_status()
        cid = original["id"]
        ids = [item["id"] for item in original["questions"]]
        self.assertEqual(len(ids), 10)
        self.assertEqual(
            len(
                {
                    item.get("groupId")
                    for item in original["questions"]
                    if item.get("groupId")
                }
            ),
            2,
        )
        self.assertTrue(all(item["origin"] == "自编" for item in original["questions"]))
        keep, change, remove = ids[:3]
        mark = dict(
            tries=3,
            ok=False,
            first=False,
            at=1234,
            review=dict(step=2, due="2026-12-31"),
            reviewed=["2026-12-28"],
        )
        state = dict(
            marks={key: mark for key in ids[:3]},
            notes={keep: "保留", remove: "归档"},
            favs=["z-other", keep, remove, "a-other"],
            dates={cid: "2027-01-05"},
            last=cid,
            daily=dict(
                day="2026-12-30",
                items=[
                    dict(cid=cid, id=key, source="到期复习") for key in (keep, remove)
                ],
            ),
            runs={
                cid: dict(
                    cid=cid,
                    ids=ids,
                    mode="顺序",
                    pos=3,
                    time=1,
                    rev=1,
                    res={key: dict(draft="A", done=True) for key in ids[:3]},
                )
            },
        )
        home = self.home()
        self.student.post(
            "/api/state",
            json=dict(
                user=home["user"], version=home["version"], state=state, studyLoop=True
            ),
        ).raise_for_status()
        source = self.admin.get(self.source).json()
        self.assertNotEqual(source["questions"][0]["id"], keep)
        source["questions"][1]["stem"] = "自编示例：We mailed three ___ today."
        source["questions"].pop(2)
        source["questions"].append(
            dict(
                stem="自编示例：blue 表示蓝色。",
                kind="判断题",
                answer="正确",
                subject="英语",
            )
        )
        self.admin.post(self.source, json=source).raise_for_status()
        self.assertEqual(self.download(1), original)
        self.admin.post(
            "/api/admin/packs/publish", json=self.release
        ).raise_for_status()
        self.assertIn("pack.publish", self.admin.get("/api/audit/logs").text)
        self.assertEqual(
            self.student.get(self.base + "/download?version=1").status_code, 404
        )
        new = self.download(2)
        previous = self.home()
        self.assertEqual(
            next(row for row in previous["courses"] if row["id"] == cid)["packUpdate"],
            2,
        )
        self.assertEqual(self.install(new, 0).status_code, 409)
        self.assertEqual(previous, self.home())
        self.assertEqual(self.student.get("/api/course/" + cid).json(), original)
        self.install(new).raise_for_status()
        self.install(new, 0).raise_for_status()
        after = self.home()
        self.assertEqual(
            len([row for row in after["courses"] if row.get("packId") == self.pack]), 1
        )
        saved = after["state"]
        self.assertEqual(saved["marks"], {keep: mark, change: mark})
        self.assertEqual(saved["notes"], {keep: "保留"})
        self.assertEqual(saved["favs"], ["z-other", keep, "a-other"])
        self.assertEqual(
            saved["packArchive"][remove],
            dict(
                marks=mark,
                notes="归档",
                favorite=True,
                result=dict(draft="A", done=True),
            ),
        )
        self.assertEqual(len(saved["daily"]["items"]), 1)
        self.assertEqual(saved["last"], new["id"])
        self.assertEqual(saved["daily"]["items"][0]["cid"], new["id"])
        run = saved["runs"][new["id"]]
        self.assertEqual(run["ids"][run["pos"]], ids[3])
        self.assertEqual(list(run["res"]), [keep])
        self.assertNotIn(remove, run["ids"])
        self.assertNotIn(run["ids"][-1], ids)
        self.assertEqual(
            self.student.get("/api/catalog/" + new["id"]).json()["total"], 10
        )
        exam = self.student.post(
            "/api/paper/" + new["id"],
            json=dict(
                rev=2, ids=[keep], responses={keep: dict(draft="B")}, sitting=1234
            ),
        )
        self.assertEqual(exam.json()["score"], 1)
        self.admin.post(
            self.manage + "/select", json=dict(version=1, enabled=True)
        ).raise_for_status()
        self.assertEqual(self.download(1), original)
        self.assertEqual(self.install(original).status_code, 409)
        self.assertEqual(self.home()["state"], saved)
        self.assertEqual(
            self.admin.post("/api/admin/packs/publish", json=self.release).status_code,
            409,
        )

    def test_migration_and_new_pack(self):
        with self.site.db() as conn:
            conn.execute("DROP TABLE pack_versions")
            conn.execute("DROP TABLE content_packs")
            conn.execute("DELETE FROM courses WHERE owner IN ('pack_source','pack')")
            conn.execute(
                "UPDATE people SET version=7,state=?",
                (json.dumps({"notes": {"math-1": "旧笔记"}}),),
            )
            conn.commit()
            for _ in range(2):
                study.migrate(
                    conn,
                    self.root / "study.db",
                    "pack_versions",
                    official_packs.initialize,
                )
            self.assertFalse(conn.execute("PRAGMA foreign_key_check").fetchall())
        self.assertEqual(self.home()["version"], 7)
        self.assertEqual(self.home()["state"]["notes"], {"math-1": "旧笔记"})
        self.assertEqual(len(self.student.get("/api/packs").json()), 1)
        draft = dict(self.release, pack=None, version=1, enabled=False)
        other = self.admin.post("/api/admin/packs/publish", json=draft).json()
        self.assertEqual(len(self.student.get("/api/packs").json()), 1)
        self.admin.post(
            f"/api/admin/packs/{other}/select", json=dict(version=1, enabled=True)
        ).raise_for_status()
        keys = [
            self.student.get(f"/api/packs/{item['id']}/download?version=1").json()[
                "index"
            ][0]["id"]
            for item in self.student.get("/api/packs").json()
        ]
        self.assertEqual(len(set(keys)), 2)
