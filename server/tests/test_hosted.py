"""The hosted server: groups made by deploy.py, and scores from a shared Google Drive folder (a pretend one here)."""
import contextlib
import io
import os
import re
import sys
import tempfile
import threading
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, ".."), os.path.join(HERE, "..", "..", "deploy")]
import deploy
import requests

from score_server.drive import DriveLibrary, folder_id
from score_server.hosted import hosted_app
from score_server.library import LibraryError
from test_server import new_store

FOLDER = "application/vnd.google-apps.folder"
ROOT, OTHER = "rootfolder-0001", "otherfolder-002"


class Answer:
    def __init__(self, status, body):
        self.status_code, self._body = status, body
        self.raw, self.text = io.BytesIO(body if isinstance(body, bytes) else b""), str(body)

    def json(self):
        return self._body

    def close(self):
        pass


#Google Drive, as far as drive.py uses it
class FakeDrive:
    def __init__(self):
        self.files, self.down, self.asked, self.page = {}, None, 0, 2
        for i in (ROOT, OTHER):
            self.add(i, "Music", None, FOLDER)

    def add(self, id_, name, parent, mime="application/pdf", data=b"%PDF"):
        self.files[id_] = {"id": id_, "name": name, "mimeType": mime, "parents": [parent] if parent else [], "trashed": False,
                           "modifiedTime": "2027-01-01T00:00:00Z",
                           **({} if mime == FOLDER else {"md5Checksum": f"md5-{hash(data) & 0xffffff}", "size": str(len(data)), "data": data})}

    def get(self, url, params=None, stream=False, timeout=None):
        self.asked += 1
        if self.down == "network":
            raise requests.ConnectionError("no")
        if self.down:
            return Answer(self.down, {"error": "x"})
        if url.endswith("/files"):
            parents = re.findall(r"'([^']+)' in parents", params["q"])
            found = [f for f in self.files.values() if set(f["parents"]) & set(parents) and not f["trashed"]]
            at = int(params.get("pageToken", 0))
            return Answer(200, {"files": [{k: v for k, v in f.items() if k != "data"} for f in found[at:at + self.page]],
                                **({"nextPageToken": str(at + self.page)} if at + self.page < len(found) else {})})
        f = self.files.get(url.rsplit("/", 1)[1])
        if not f:
            return Answer(404, {})
        return Answer(200, f["data"] if params.get("alt") == "media" else f)


class DriveTest(unittest.TestCase):
    def setUp(self):
        self.drive = d = FakeDrive()
        d.add("jigsfolder-0001", "Jigs", ROOT, FOLDER)
        d.add("sets-folder-001", "Sets", "jigsfolder-0001", FOLDER)
        d.add("cobbler-file-01", "The Cobbler.pdf", "jigsfolder-0001", data=b"%PDF-cobbler")
        d.add("longset-file-01", "Long set.PDF", "sets-folder-001")
        d.add("top-score-00001", "Reel.pdf", ROOT)
        d.add("notes-file-0001", "notes.txt", ROOT, "text/plain")
        d.add("hidden-folder-1", "_old", ROOT, FOLDER)
        d.add("hidden-file-001", "Old.pdf", "hidden-folder-1")
        d.add("secret-file-001", "Someone else's.pdf", OTHER)
        self.library = DriveLibrary(d)
        self.group = {"id": "g", "folder": ROOT}


class Library(DriveTest):
    def names(self):
        return [(s["folder"], s["title"]) for s in self.library.scores(self.group)]

    #as if the last look was this long ago
    def later(self, seconds):
        scores, at = self.library._lists[ROOT]
        self.library._lists[ROOT] = (scores, at - seconds)

    def test_lists_every_pdf_with_its_folder(self):
        self.assertEqual(self.names(), [("", "Reel"), ("Jigs", "The Cobbler"), ("Jigs/Sets", "Long set")])

    def test_looks_once_a_minute(self):
        self.names()
        asked = self.drive.asked
        self.names()
        self.assertEqual(self.drive.asked, asked)
        self.later(61)
        self.names()
        self.assertGreater(self.drive.asked, asked)

    def test_opens_only_what_is_in_the_groups_folder(self):
        f, edition, size = self.library.open(self.group, "cobbler-file-01")
        self.assertEqual((f.read(), size), (b"%PDF-cobbler", 12))
        for other in ("secret-file-001", "hidden-file-001", "notes-file-0001", "no-such-file-1"):
            self.assertIsNone(self.library.open(self.group, other))

    def test_a_new_version_is_a_new_edition_of_the_same_score(self):
        before = {s["id"]: s["edition"] for s in self.library.scores(self.group)}
        self.drive.add("cobbler-file-01", "Cobbler, in G.pdf", ROOT, data=b"%PDF-better")
        self.later(61)
        after = {s["id"]: s["edition"] for s in self.library.scores(self.group)}
        self.assertEqual(set(before), set(after))
        self.assertNotEqual(before["cobbler-file-01"], after["cobbler-file-01"])

    def test_trouble_never_looks_like_a_shorter_list(self):
        whole = self.names()
        for trouble in ("network", 500, 403, 429, 404):
            self.later(61)
            self.drive.down = trouble
            self.assertEqual(self.names(), whole)
            self.drive.down = None
        self.later(7 * 3600)
        self.drive.down = 500
        self.assertRaises(LibraryError, self.names)
        for trouble in ("network", 500, 404):
            self.drive.down = trouble
            self.assertRaises(LibraryError, DriveLibrary(self.drive).scores, self.group)

    def test_half_a_list_is_no_list(self):
        get, calls = self.drive.get, []

        def breaks(url, **kwargs):
            calls.append(url)
            return Answer(500, {}) if len(calls) == 4 else get(url, **kwargs)
        self.drive.get = breaks
        self.assertRaises(LibraryError, self.names)

    def test_folder_that_was_unshared_or_deleted(self):
        del self.drive.files[ROOT]
        with self.assertRaisesRegex(LibraryError, "stopped sharing"):
            self.names()
        self.drive.add(ROOT, "Music", None, FOLDER)
        self.drive.files[ROOT]["trashed"] = True
        with self.assertRaisesRegex(LibraryError, "deleted"):
            self.names()

    def test_folder_links(self):
        for text in ("https://drive.google.com/drive/folders/1KfHE2fWf9f_xE3ytugvkMMLFCRxbaaRo?usp=sharing", "1KfHE2fWf9f_xE3ytugvkMMLFCRxbaaRo",
                     "https://drive.google.com/drive/u/0/folders/1KfHE2fWf9f_xE3ytugvkMMLFCRxbaaRo", " https://drive.google.com/open?id=1KfHE2fWf9f_xE3ytugvkMMLFCRxbaaRo "):
            self.assertEqual(folder_id(text), "1KfHE2fWf9f_xE3ytugvkMMLFCRxbaaRo")
        for text in ("", "my folder", "https://example.com/", "x' in parents or '1' = '1"):
            self.assertIsNone(folder_id(text))


class Hosted(DriveTest):
    KEY = {"X-Admin-Key": "sesame"}

    def setUp(self):
        super().setUp()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = new_store(os.path.join(folder.name, "db.sqlite3"))
        self.addCleanup(self.store.close)
        self.http = hosted_app(self.store, self.library, "sesame", "reader@example.com").test_client()

    def admin(self, path="", headers=KEY, **body):
        return self.http.post(f"/api/admin/groups{path}", json=body, headers=headers)

    def join(self, code, **headers):
        return self.http.post("/api/join", json={"code": code, "name": "Ann"}, headers=headers)

    def test_a_group_from_start_to_finish(self):
        made = self.admin(name="Band", folder=f"https://drive.google.com/drive/folders/{ROOT}").json
        self.assertEqual((made["name"], made["scores"]), ("Band", 3))
        me = {"Authorization": "Bearer " + self.join(made["join_code"]).json["token"]}
        rest = self.http.get("/api/sync", headers=me).json["rest"]
        self.assertEqual([s["title"] for s in rest["scores"]], ["Reel", "The Cobbler", "Long set"])
        r = self.http.get("/api/scores/cobbler-file-01/file", headers=me)
        self.assertEqual((r.data, r.headers["X-Size"]), (b"%PDF-cobbler", "12"))
        self.assertEqual(self.http.get("/api/scores/secret-file-001/file", headers=me).status_code, 404)

    def test_a_folder_the_server_cannot_see(self):
        r = self.admin(name="Band", folder="not-shared-folder")
        self.assertEqual(r.status_code, 400)
        self.assertIn("Share the folder with reader@example.com as a Viewer", r.json["description"])
        self.assertEqual(self.http.get("/api/admin/groups", headers=self.KEY).json, {"groups": []})

    def test_new_codes_replace_the_old_ones(self):
        old = self.admin(name="Band", folder=ROOT).json
        me = {"Authorization": "Bearer " + self.join(old["join_code"]).json["token"]}
        new = self.admin(f"/{old['id']}", new_codes=True).json
        self.assertEqual([self.join(c).status_code for c in (old["join_code"], old["leader_code"], new["join_code"], new["leader_code"])], [403, 403, 200, 200])
        self.assertEqual(self.http.get("/api/sync", headers=me).status_code, 200)  # who is in stays in
        self.assertEqual(self.admin(f"/{old['id']}", folder=OTHER).json["scores"], 1)

    def test_only_with_the_admin_key(self):
        for headers in ({}, {"X-Admin-Key": ""}, {"X-Admin-Key": "sesam"}, {"X-Admin-Key": "é"}):
            self.assertEqual(self.admin(headers=headers, name="Band", folder=ROOT).status_code, 403)
            self.assertEqual(self.http.get("/api/admin/groups", headers=headers).status_code, 403)
        none = hosted_app(self.store, self.library, "").test_client()
        self.assertEqual(none.get("/api/admin/groups", headers={"X-Admin-Key": ""}).status_code, 403)

    def test_guessing_is_slowed_by_the_real_address_whatever_the_caller_claims(self):
        tries = [self.join("NOPE", **{"X-Forwarded-For": f"10.0.0.{i}, 203.0.113.7"}).status_code for i in range(12)]
        self.assertEqual(tries, [403] * 10 + [429] * 2)
        self.assertEqual(self.join("NOPE", **{"X-Forwarded-For": "203.0.113.8"}).status_code, 403)

    def test_odd_codes(self):
        for code in ("a/b", "..", "__x__", "é", " ", "x" * 1000):
            self.assertEqual(self.join(code).status_code, 403)
        self.assertEqual(self.http.post("/api/join", json=[1]).status_code, 400)

    def test_the_dev_app_says_so(self):
        with tempfile.TemporaryDirectory() as folder:
            for name, text in (("index.html", "<title>Score Viewer</title>"), ("manifest.webmanifest", '{"name": "Score Viewer", "short_name": "Scores"}')):
                with open(os.path.join(folder, name), "w", encoding="utf-8") as f:
                    f.write(text)
            store = new_store(os.path.join(folder, "other.sqlite3"))
            dev = hosted_app(store, self.library, "sesame", app_folder=folder, label="dev").test_client()
            self.assertIn("<title>Score Viewer (dev)</title>", dev.get("/").text)
            r = dev.get("/manifest.webmanifest")
            self.assertEqual((r.json["name"], r.json["short_name"], r.headers["Cache-Control"]), ("Score Viewer (dev)", "Scores (dev)", "no-cache"))
            with hosted_app(store, self.library, "sesame", app_folder=folder, label="").test_client().get("/") as real:
                self.assertIn(b"<title>Score Viewer</title>", real.data)
            getattr(getattr(store, "_db", None), "close", lambda: None)()

    def test_safety_headers(self):
        r = self.http.get("/api/hello")
        self.assertIn("default-src 'self'", r.headers["Content-Security-Policy"])
        self.assertEqual((r.headers["X-Content-Type-Options"], r.headers["Cache-Control"]), ("nosniff", "no-store"))
        self.assertIn("max-age", r.headers["Strict-Transport-Security"])


class Commands(DriveTest):
    """deploy.py's group commands, over the network to a running server. Only Google's command-line tool is pretend."""

    def setUp(self):
        super().setUp()
        from waitress.server import create_server
        self.store = new_store(":memory:")
        self.server = create_server(hosted_app(self.store, self.library, "sesame", "reader@example.com"), host="127.0.0.1", port=0)
        threading.Thread(target=self.server.run, daemon=True).start()
        self.addCleanup(self.server.close)
        self.key = "sesame"

    def command(self, *args):
        def google(runner, command, **_):
            return self.key if "secrets" in command else f"http://127.0.0.1:{self.server.effective_port}"
        with mock.patch.object(deploy.Runner, "run", google), contextlib.redirect_stdout(io.StringIO()) as out:
            deploy.main(list(args))
        return out.getvalue()

    def test_a_group_from_start_to_finish(self):
        self.assertIn("no groups yet", self.command("groups", "--app", "prod"))
        made = self.command("group", "--app", "prod", "--name", "Our band", "--folder", f"https://drive.google.com/drive/folders/{ROOT}?usp=sharing")
        self.assertIn("Our band: 3 scores", made)
        group = self.store.groups()[0]
        self.assertIn(f"/#join={group['join_code']}", made)
        self.assertIn(group["leader_code"], self.command("groups", "--app", "prod"))
        self.assertNotIn(group["join_code"], self.command("new-codes", "--app", "prod", "--group", group["id"]))
        self.command("folder", "--app", "prod", "--group", group["id"], "--folder", OTHER)
        self.assertEqual(self.store.groups()[0]["folder"], OTHER)

    def test_problems_are_explained(self):
        with self.assertRaisesRegex(SystemExit, "Share the folder with reader@example.com"):
            self.command("group", "--app", "prod", "--name", "x", "--folder", "not-shared-folder-1")
        self.key = "wrong"
        with self.assertRaisesRegex(SystemExit, "admin key is wrong"):
            self.command("groups", "--app", "prod")


if __name__ == "__main__":
    unittest.main()
