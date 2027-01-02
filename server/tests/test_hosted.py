"""The hosted server: groups made by deploy.py, scores from a shared Google Drive folder (a pretend one here), and scores
the app keeps itself: in a folder, or with STORAGE_EMULATOR_HOST in a bucket on a stand-in for Cloud Storage."""
import contextlib
import io
import os
import re
import sys
import tempfile
import threading
import unittest
import uuid
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, ".."), os.path.join(HERE, "..", "..", "deploy")]
import deploy
import requests

from score_server.drive import DriveLibrary, folder_id
from score_server.hosted import hosted_app
from score_server.files import Bucket, DiskFiles
from score_server.library import LibraryError
from score_server.own import OwnLibrary, PIECE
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


def new_files(folder):
    if "STORAGE_EMULATOR_HOST" not in os.environ:
        return DiskFiles(folder)
    name = f"t{uuid.uuid4().hex[:12]}"
    requests.post(f"{os.environ['STORAGE_EMULATOR_HOST']}/storage/v1/b", json={"name": name}, timeout=10).raise_for_status()
    return Bucket(name)


#Google Drive, as far as drive.py uses it
class FakeDrive:
    def __init__(self):
        self.files, self.down, self.asked, self.page = {}, None, 0, 2
        self.editor, self.not_ours = False, set()  # files that only their owner may move
        for i in (ROOT, OTHER):
            self.add(i, "Music", None, FOLDER)

    def add(self, id_, name, parent, mime="application/pdf", data=b"%PDF"):
        self.files[id_] = {"id": id_, "name": name, "mimeType": mime, "parents": [parent] if parent else [], "trashed": False,
                           "modifiedTime": "2027-01-01T00:00:00Z",
                           **({} if mime == FOLDER else {"md5Checksum": f"md5-{hash(data) & 0xffffff}", "size": str(len(data)), "data": data})}

    def request(self, method, url, params=None, json=None, stream=False, timeout=None):
        return self.get(url, params=params) if method == "GET" else self.change(method, url, params, json)

    def change(self, method, url, params, body):
        if self.down:
            return Answer(self.down, {"error": "x"})
        if not self.editor or url.rsplit("/", 1)[1] in self.not_ours:
            return Answer(403, {"error": "insufficientFilePermissions"})
        if method == "POST":
            made = f"made-folder-{len(self.files):04}"
            self.add(made, body["name"], body["parents"][0], body["mimeType"])
            return Answer(200, {"id": made})
        f = self.files[url.rsplit("/", 1)[1]]
        f.update(body)
        if "addParents" in params:
            f["parents"] = [p for p in f["parents"] if p not in params["removeParents"].split(",")] + [params["addParents"]]
        return Answer(200, {"id": f["id"]})

    def get(self, url, params=None):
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
        return Answer(200, f["data"] if params.get("alt") == "media" else {**f, "capabilities": {"canAddChildren": self.editor}})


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
        had, at, version = self.library._lists[ROOT]
        self.library._lists[ROOT] = (had, at - seconds, version)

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
        self.own = OwnLibrary(self.store, new_files(os.path.join(folder.name, "files")))
        self.http = hosted_app(self.store, self.library, self.own, "sesame", "reader@example.com").test_client()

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
        self.assertIn("Share the folder with reader@example.com as an Editor", r.json["description"])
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
        none = hosted_app(self.store, self.library, None, "").test_client()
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
            dev = hosted_app(store, self.library, None, "sesame", app_folder=folder, label="dev").test_client()
            self.assertIn("<title>Score Viewer (dev)</title>", dev.get("/").text)
            r = dev.get("/manifest.webmanifest")
            self.assertEqual((r.json["name"], r.json["short_name"], r.headers["Cache-Control"]), ("Score Viewer (dev)", "Scores (dev)", "no-cache"))
            with hosted_app(store, self.library, None, "sesame", app_folder=folder, label="").test_client().get("/") as real:
                self.assertIn(b"<title>Score Viewer</title>", real.data)
            getattr(getattr(store, "_db", None), "close", lambda: None)()

    # ---- adding and sorting ----

    #(a group, its leader, a member)
    def new_group(self, folder=None):
        made = self.admin(name="Band", **({"folder": folder} if folder else {})).json
        return made, *({"Authorization": "Bearer " + self.join(made[c]).json["token"]} for c in ("leader_code", "join_code"))

    def rest(self, me):
        return self.http.get("/api/sync", headers=me).json["rest"]

    def listed(self, me):
        return [(s["folder"], s["title"]) for s in self.rest(me)["scores"]]

    def post(self, me, path, **body):
        return self.http.post(f"/api/{path}", json=body, headers=me)

    def add(self, me, title, folder="", data=b"%PDF-1.7 tune", **more):
        pieces = [data[i:i + PIECE] for i in range(0, len(data), PIECE)]
        for n, piece in enumerate(pieces):
            r = self.http.put(f"/api/uploads/up1/{n}", data=piece, headers=me)
            if r.status_code != 204:
                return r
        return self.post(me, "scores", **{"upload": "up1", "pieces": len(pieces), "size": len(data), "title": title, "folder": folder, **more})

    def read(self, me, score_id):
        with self.http.get(f"/api/scores/{score_id}/file", headers=me) as r:
            return r.data if r.status_code == 200 and int(r.headers["X-Size"]) == len(r.data) else r.status_code

    def test_the_app_keeps_scores_for_a_group_with_no_folder(self):
        _, lee, ann = self.new_group()
        self.assertEqual(self.listed(lee), [])
        long = b"%PDF-1.7 " + os.urandom(PIECE + 1000)
        made = self.add(lee, "Long set", "Jigs / Session", long).json
        self.assertEqual(self.listed(ann), [("Jigs/Session", "Long set")])
        self.assertEqual(self.read(ann, made["id"]), long)
        self.assertEqual(self.rest(ann)["scores"][0]["edition"], made["edition"])

    def test_a_new_version_is_the_same_score(self):
        _, lee, ann = self.new_group()
        old = self.add(lee, "Reel", "Reels").json
        new = self.add(lee, "Anything", "Elsewhere", b"%PDF-better", replace=old["id"]).json
        self.assertEqual((new["id"], self.listed(ann), self.read(ann, old["id"])), (old["id"], [("Reels", "Reel")], b"%PDF-better"))
        self.assertNotEqual(new["edition"], old["edition"])
        self.assertEqual(self.add(lee, "x", replace="nothing").status_code, 503)

    def test_who_may_add_and_sort(self):
        _, lee, ann = self.new_group()
        self.assertEqual((self.rest(lee)["group"]["can"], self.rest(ann)["group"]["can"]), ({"add": True, "sort": True}, {"add": False, "sort": False}))
        one = self.add(lee, "Reel").json["id"]
        self.assertEqual(self.add(ann, "Mine").status_code, 403)
        for path, more in (("scores/move", {"folder": "x"}), ("scores/remove", {}), ("scores/restore", {})):
            self.assertEqual(self.post(ann, path, ids=[one], **more).status_code, 403)
        self.assertEqual(self.post(ann, f"scores/{one}/title", title="x").status_code, 403)
        self.assertEqual(self.post(ann, "group", members_add=True).status_code, 403)
        self.assertEqual(self.post(lee, "group", members_add=True).status_code, 204)
        self.assertEqual(self.rest(ann)["group"]["can"], {"add": True, "sort": False})
        self.assertEqual(self.add(ann, "Mine").status_code, 200)
        self.assertEqual(self.add(ann, "Mine", replace=one).status_code, 403)  # only ever a new one
        self.assertEqual(self.listed(ann), [("", "Mine"), ("", "Reel")])

    def test_sorting(self):
        _, lee, ann = self.new_group()
        a, b = (self.add(lee, t).json["id"] for t in ("A", "B"))
        self.assertEqual(self.post(lee, "scores/move", ids=[a, b], folder="Jigs").status_code, 204)
        self.assertEqual(self.post(lee, f"scores/{a}/title", title="A new name").status_code, 204)
        self.assertEqual(self.listed(ann), [("Jigs", "A new name"), ("Jigs", "B")])
        self.post(lee, "scores/remove", ids=[b])
        self.assertEqual((self.listed(ann), self.read(ann, b)), ([("Jigs", "A new name")], 404))
        gone = self.http.get("/api/scores/removed", headers=lee).json["scores"]
        self.assertEqual([(s["id"], s["title"]) for s in gone], [(b, "B")])
        self.assertEqual(self.http.get("/api/scores/removed", headers=ann).json, {"scores": []})
        self.post(lee, "scores/restore", ids=[b])
        self.assertEqual(self.read(ann, b), b"%PDF-1.7 tune")

    def test_groups_cannot_touch_each_others_scores(self):
        (_, lee, _), (_, max_, _) = self.new_group(), self.new_group()
        one = self.add(lee, "Reel").json["id"]
        self.assertEqual((self.listed(max_), self.read(max_, one)), ([], 404))
        self.post(max_, "scores/remove", ids=[one])
        self.post(max_, "scores/move", ids=[one], folder="Stolen")
        self.assertEqual(self.add(max_, "x", replace=one).status_code, 503)
        self.assertEqual(self.listed(lee), [("", "Reel")])

    def test_what_is_refused(self):
        _, lee, _ = self.new_group()
        self.assertIn("isn't a PDF", self.add(lee, "x", data=b"GIF89a").json["description"])
        for more in ({"pieces": 2}, {"size": 999}):  # a piece that never came, and one cut short
            self.assertIn("Add it again", self.add(lee, "x", **more).json["description"])
        for title, folder in (("", ""), ("a/b", ""), ("x" * 201, ""), ("x", "_Removed"), ("x", "a/.b"), ("x\n", ""), ("x", "a/b/c/d/e/f")):
            self.assertEqual(self.add(lee, title, folder).status_code, 400, (title, folder))
        self.assertEqual(self.http.put("/api/uploads/up/25", data=b"x", headers=lee).status_code, 400)
        self.assertEqual(self.http.put("/api/uploads/up/0", data=b"%PDF-" + b"x" * PIECE, headers=lee).status_code, 400)
        for ids in (None, [], ["a/b"], ["x"] * 101):
            self.assertEqual(self.post(lee, "scores/remove", ids=ids).status_code, 400)
        self.assertEqual(self.listed(lee), [])

    def test_sorting_a_drive_folder(self):
        _, lee, ann = self.new_group(ROOT)
        self.assertEqual(self.rest(lee)["group"]["can"], {"add": False, "sort": False})  # shared as a Viewer
        self.assertEqual(self.post(lee, "scores/move", ids=["top-score-00001"], folder="Jigs").status_code, 403)
        self.drive.editor = True
        self.store.update_group(self.store.groups()[0]["id"])
        self.assertEqual((self.rest(lee)["group"]["can"], self.rest(ann)["group"]["can"]), ({"add": False, "sort": True}, {"add": False, "sort": False}))
        self.post(lee, "scores/move", ids=["top-score-00001"], folder="Jigs/Sets")
        self.assertEqual(self.drive.files["top-score-00001"]["parents"], ["sets-folder-001"])  # the folder that was there
        self.post(lee, "scores/move", ids=["top-score-00001", "secret-file-001"], folder="Reels/Fast")
        self.assertEqual(self.listed(ann), [("Jigs", "The Cobbler"), ("Jigs/Sets", "Long set"), ("Reels/Fast", "Reel")])
        self.assertEqual(self.drive.files["secret-file-001"]["parents"], [OTHER])
        self.post(lee, "scores/cobbler-file-01/title", title="Cobbler in G")
        self.assertEqual(self.drive.files["cobbler-file-01"]["name"], "Cobbler in G.pdf")
        self.post(lee, "scores/remove", ids=["cobbler-file-01"])
        self.assertNotIn(("Jigs", "Cobbler in G"), self.listed(ann))
        self.assertEqual([s["id"] for s in self.http.get("/api/scores/removed", headers=lee).json["scores"]], ["cobbler-file-01"])
        self.post(lee, "scores/restore", ids=["cobbler-file-01"])
        self.assertIn(("", "Cobbler in G"), self.listed(ann))
        self.drive.not_ours.add("longset-file-01")
        r = self.post(lee, "scores/move", ids=["longset-file-01"], folder="Jigs")
        self.assertIn("only be moved by their owner", r.json["description"])

    def test_trying_out_a_drive_folder(self):
        made, _, _ = self.new_group(ROOT)
        steps = lambda: [(s["ok"], s["what"]) for s in self.admin(f"/{made['id']}/try-drive").json["steps"]]
        self.assertEqual(steps(), [(True, "Read the folder: 3 scores"), (False, "May change the folder")])
        self.drive.editor = True
        self.store.update_group(made["id"])
        before = {i: f["parents"] for i, f in self.drive.files.items()}
        self.assertEqual([ok for ok, _ in steps()], [True] * 5)
        self.assertEqual({i: self.drive.files[i]["parents"] for i in before}, before)
        self.drive.not_ours.add("top-score-00001")
        self.assertIn((False, "Move “Reel” into it"), steps())
        self.assertEqual(self.admin(f"/{self.new_group()[0]['id']}/try-drive").status_code, 404)

    def test_leaving_drive_keeps_the_same_scores(self):
        made, lee, ann = self.new_group(ROOT)
        before = self.rest(ann)["scores"]
        with mock.patch("score_server.hosted.COPY_FOR", -1):
            self.assertEqual(self.admin(f"/{made['id']}/leave-drive").json, {"left": 3})  # out of time at once
        self.assertEqual(self.store.get_group(made["id"])["folder"], ROOT)
        self.assertEqual(self.admin(f"/{made['id']}/leave-drive").json, {"left": 0})
        self.drive.down = 500
        self.assertEqual(self.rest(ann)["scores"], before)  # the same ids and editions: marks stay, and nobody downloads again
        self.assertEqual(self.read(ann, "cobbler-file-01"), b"%PDF-cobbler")
        self.assertEqual(self.rest(lee)["group"]["can"], {"add": True, "sort": True})

    def test_leaving_drive_notices_what_changed_since_it_began(self):
        made, _, ann = self.new_group(ROOT)
        self.own.copy_in(self.store.get_group(made["id"]), self.library, lambda: False)
        self.drive.add("cobbler-file-01", "Cobbler in G.pdf", ROOT, data=b"%PDF-cobbler")
        self.drive.files["longset-file-01"]["trashed"] = True
        self.store.update_group(made["id"])
        self.admin(f"/{made['id']}/leave-drive")
        self.assertEqual(self.listed(ann), [("", "Cobbler in G"), ("", "Reel")])

    def test_an_app_that_was_never_given_a_bucket(self):
        http = hosted_app(self.store, self.library, None, "sesame").test_client()
        _, lee, _ = self.new_group()
        rest = http.get("/api/sync", headers=lee).json["rest"]
        self.assertEqual((rest["scores"], "deploy.py setup" in rest["problem"]), (None, True))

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
        kept = tempfile.TemporaryDirectory()
        self.addCleanup(kept.cleanup)
        self.files = new_files(kept.name)
        self.server = create_server(hosted_app(self.store, self.library, OwnLibrary(self.store, self.files), "sesame", "reader@example.com"), host="127.0.0.1", port=0)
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
        with self.assertRaisesRegex(SystemExit, "as a Viewer. Make it an Editor"):
            self.command("try-drive", "--app", "prod", "--group", group["id"])
        self.drive.editor = True
        self.store.update_group(group["id"])
        self.assertIn("Google allows all of it", self.command("try-drive", "--app", "prod", "--group", group["id"]))
        self.assertIn("keeps its own scores now", self.command("leave-drive", "--app", "prod", "--group", group["id"]))
        self.assertIsNone(self.store.groups()[0]["folder"])
        self.assertIn("No scores yet", self.command("group", "--app", "prod", "--name", "Another"))

    def test_problems_are_explained(self):
        with self.assertRaisesRegex(SystemExit, "Share the folder with reader@example.com"):
            self.command("group", "--app", "prod", "--name", "x", "--folder", "not-shared-folder-1")
        self.key = "wrong"
        with self.assertRaisesRegex(SystemExit, "admin key is wrong"):
            self.command("groups", "--app", "prod")


if __name__ == "__main__":
    unittest.main()
