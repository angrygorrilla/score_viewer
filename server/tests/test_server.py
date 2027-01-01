"""The server's tests. They run on SQLite, and with SCORE_STORE=firestore on the Firestore emulator instead
(FIRESTORE_EMULATOR_HOST says where it is; .github/workflows/test.yml runs both)."""
import os
import sys
import tempfile
import unittest
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from score_server.library import FolderLibrary
from score_server.main import create_app
from score_server.store import Store

FIRESTORE = os.environ.get("SCORE_STORE") == "firestore"


def new_store(path):
    if FIRESTORE:
        from score_server.firestore_store import FirestoreStore
        return FirestoreStore("demo-score-viewer", f"t{uuid.uuid4().hex[:12]}")
    return Store(path)


#everything in the store, as text
def stored(store):
    if not FIRESTORE:
        return "\n".join(store._db.iterdump())

    def walk(collections):
        for c in collections:
            for doc in c.stream():
                yield f"{doc.reference.path} {doc.to_dict()}"
                yield from walk(doc.reference.collections())
    return "\n".join(walk(store._db.collections()))


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.scores = os.path.join(self.folder.name, "scores")
        self.write("Jigs/The Cobbler.pdf", b"%PDF-cobbler")
        self.write("Reels/Red Haired Boy.pdf", b"%PDF-red")
        self.store = new_store(os.path.join(self.folder.name, "db.sqlite3"))
        self.addCleanup(self.store.close)
        self.group = self.store.create_group("Band")
        known = Store(os.path.join(self.folder.name, "library.sqlite3"))  # the folder library always keeps its list in SQLite
        self.addCleanup(known.close)
        self.library = FolderLibrary(known, self.scores)
        self.library.LOOK_AGAIN_AFTER = -1  # every time
        self.http = create_app(self.store, self.library).test_client()
        self.ann, self.ann_id = self.join("Ann")
        self.ben, self.ben_id = self.join("Ben")
        self.lee, self.lee_id = self.join("Lee", self.group["leader_code"])

    def write(self, path, data):
        full = os.path.join(self.scores, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "wb") as f:
            f.write(data)

    def join(self, name, code=None):
        r = self.http.post("/api/join", json={"code": code or self.group["join_code"], "name": name})
        self.assertEqual(r.status_code, 200, r.json)
        return {"Authorization": f"Bearer {r.json['token']}"}, r.json["member"]

    def mark(self, author, **changes):
        return {"id": "m1", "score": "s1", "page": 0, "edition": "e", "author": author, "visibility": "shared", "rev": 1,
                "device": "d1", "deleted": False, "created": 1, "origin": "hand", "bar": None,
                "content": {"type": "text", "x": .1, "y": .2, "size": .02, "color": "#112233", "text": "Solo"}, **changes}

    def post(self, as_, *marks):
        r = self.http.post("/api/marks", json={"marks": list(marks)}, headers=as_)
        self.assertEqual(r.status_code, 200, r.json)
        return r.json["refused"]

    def sync(self, as_, marks=0, tag="", http=None):
        r = (http or self.http).get(f"/api/sync?marks={marks}&tag={tag}", headers=as_)
        self.assertEqual(r.status_code, 200, r.json)
        return r.json

    def seen(self, as_, since=0):
        return self.sync(as_, since)

    def rest(self, as_):
        return self.sync(as_)["rest"]

    def titles(self):
        return {s["title"]: s["id"] for s in self.rest(self.ann)["scores"]}


class Members(ServerTest):
    def test_everything_needs_a_member(self):
        for path in ("sync", "scores/x/file"):
            self.assertEqual(self.http.get(f"/api/{path}").status_code, 401)
            self.assertEqual(self.http.get(f"/api/{path}", headers={"Authorization": "Bearer nope"}).status_code, 401)
        self.assertEqual(self.http.post("/api/marks", json={"marks": []}).status_code, 401)

    def test_codes(self):
        self.assertEqual(self.rest(self.ann)["group"]["role"], "member")
        leader = self.rest(self.lee)["group"]
        self.assertEqual((leader["role"], leader["join_code"]), ("leader", self.group["join_code"]))
        self.assertNotIn("join_code", self.rest(self.ann)["group"])
        self.assertEqual([m["name"] for m in leader["members"]], ["Ann", "Ben", "Lee"])

    def test_guessing_codes_is_slowed(self):
        answers = [self.http.post("/api/join", json={"code": f"WRONG{i}", "name": "X"}).status_code for i in range(12)]
        self.assertEqual(answers, [403] * 10 + [429] * 2)

    def test_tokens_are_not_stored(self):
        token = self.ann["Authorization"].split()[1]
        self.assertNotIn(token, stored(self.store))


class Marks(ServerTest):
    def test_a_shared_mark_reaches_the_others(self):
        self.assertEqual(self.post(self.ann, self.mark(self.ann_id)), {})
        seen = self.seen(self.ben)
        self.assertEqual(seen["marks"], [self.mark(self.ann_id)])
        self.assertEqual(self.seen(self.ben, seen["next"])["marks"], [])

    def test_private_and_unsorted_marks_are_refused_and_not_kept(self):
        for v in ("private", "unsorted", None, "Shared"):
            self.assertEqual(self.post(self.ann, self.mark(self.ann_id, visibility=v)), {"m1": "not_shared"})
        self.assertNotIn("Solo", stored(self.store))

    def test_only_the_author_changes_a_mark(self):
        self.post(self.ann, self.mark(self.ann_id))
        for author in (self.ann_id, self.ben_id):
            for deleted in (True, False):
                self.assertEqual(self.post(self.ben, self.mark(author, rev=9, deleted=deleted)), {"m1": "not_yours"})
        self.assertEqual(self.post(self.lee, self.mark(self.ann_id, rev=9)), {"m1": "not_yours"})
        self.assertEqual(self.post(self.ben, self.mark(self.ann_id, id="m2")), {"m2": "not_yours"})
        self.assertEqual(self.seen(self.ann)["marks"][0]["rev"], 1)

    def test_an_old_version_changes_nothing(self):
        self.post(self.ann, self.mark(self.ann_id, rev=3, page=3))
        at = self.seen(self.ann)["next"]
        self.assertEqual(self.post(self.ann, self.mark(self.ann_id, rev=2, page=2), self.mark(self.ann_id, rev=3, page=3)), {})
        self.assertEqual(self.seen(self.ann, at)["marks"], [])

    def test_taking_a_mark_back_empties_it(self):
        self.post(self.ann, self.mark(self.ann_id))
        self.post(self.ann, self.mark(self.ann_id, rev=2, deleted=True))  # even if its content is sent along
        seen = self.seen(self.ben)["marks"]
        self.assertEqual([(m["deleted"], m["content"]) for m in seen], [(True, None)])
        self.assertNotIn("Solo", stored(self.store))

    def test_the_leaders_removal_is_final(self):
        self.post(self.ann, self.mark(self.ann_id, rev=5))
        self.assertEqual(self.post(self.lee, self.mark(self.ann_id, rev=1, deleted=True)), {})
        self.assertEqual(self.post(self.ann, self.mark(self.ann_id, rev=99)), {"m1": "removed"})
        seen = self.seen(self.ann)["marks"][0]
        self.assertEqual((seen["removed"], seen["content"], seen["author"]), (True, None, self.ann_id))

    def test_groups_do_not_see_each_other(self):
        other = self.store.create_group("Other band")
        zoe, zoe_id = self.join("Zoe", other["join_code"])
        self.post(self.ann, self.mark(self.ann_id))
        self.assertEqual(self.seen(zoe)["marks"], [])
        self.assertEqual(self.post(zoe, self.mark(zoe_id, rev=9)), {})  # the same id, in another group
        self.assertEqual(self.seen(self.ann)["marks"][0]["author"], self.ann_id)
        self.assertEqual([m["name"] for m in self.rest(zoe)["group"]["members"]], ["Zoe"])

    def test_malformed_marks_are_refused_one_by_one(self):
        text = self.mark(self.ann_id)["content"]
        bad = [dict(rev=0), dict(rev=True), dict(rev=1.5), dict(page=-1), dict(deleted="no"), dict(id="a b"), dict(content=None),
               dict(content={**text, "type": "video"}), dict(content={**text, "type": ["text"]}), dict(content={**text, "x": "1"}),
               dict(content={**text, "color": "red;}"}), dict(content={**text, "text": "x" * 501}), dict(content={**text, "size": 9}),
               dict(content={"type": "stroke", "size": .01, "color": "#000000", "strokes": [[[0, 0]]]}), dict(origin="other")]
        for b in bad:
            with self.subTest(b):
                self.assertEqual(list(self.post(self.ann, self.mark(self.ann_id, **b)).values()), ["invalid"])
        self.assertEqual(self.post(self.ann, "nonsense", None, self.mark(self.ann_id, id="ok")), {"nonsense": "invalid", "None": "invalid"})
        self.assertEqual(self.http.post("/api/marks", data=b'{"marks":[{"id":"x","rev":NaN}]}', headers=self.ann, content_type="application/json").status_code, 200)
        self.assertEqual([m["id"] for m in self.seen(self.ann)["marks"]], ["ok"])

    def test_unknown_fields_are_dropped(self):
        self.post(self.ann, self.mark(self.ann_id, dirty=True, note="x", content={**self.mark("")["content"], "extra": 1}))
        self.assertEqual(self.seen(self.ben)["marks"], [self.mark(self.ann_id)])

    def test_a_long_history_comes_in_parts(self):
        import score_server.store as store
        whole = self.mark(self.ann_id, content={**self.mark("")["content"], "text": "x" * 400})
        self.addCleanup(setattr, store, "PAGE_BYTES", store.PAGE_BYTES)
        store.PAGE_BYTES = 2000
        self.post(self.ann, *[{**whole, "id": f"m{i}"} for i in range(9)])
        ids, at, asked = [], 0, 0
        while True:
            got, asked = self.sync(self.ben, at), asked + 1
            ids, at = ids + [m["id"] for m in got["marks"]], got["next"]
            if not got["more"]:
                break
        self.assertEqual(ids, [f"m{i}" for i in range(9)])
        self.assertGreater(asked, 2)

    def test_the_same_mark_twice_at_once(self):
        self.post(self.ann, self.mark(self.ann_id, rev=1), self.mark(self.ann_id, rev=3, page=3), self.mark(self.ann_id, rev=2, page=2))
        self.assertEqual([(m["rev"], m["page"]) for m in self.seen(self.ben)["marks"]], [(3, 3)])


class Sync(ServerTest):
    def test_says_nothing_when_nothing_has_changed(self):
        first = self.sync(self.ann)
        again = self.sync(self.ann, first["next"], first["tag"])
        self.assertEqual((again["marks"], again["rest"], again["tag"]), ([], None, first["tag"]))

    def test_marks_alone_do_not_send_the_rest(self):
        first = self.sync(self.ann)
        self.post(self.ben, self.mark(self.ben_id))
        again = self.sync(self.ann, first["next"], first["tag"])
        self.assertEqual((len(again["marks"]), again["rest"]), (1, None))

    def test_the_rest_comes_after_any_change_to_it(self):
        def scores():
            self.write("New.pdf", b"%PDF-new")

        def setlist():
            self.http.put("/api/setlists/s1", json={"base": 0, "name": "Gig", "items": []}, headers=self.ben)

        def gone():
            self.http.delete("/api/setlists/s1", headers=self.ben)
        for change in (scores, setlist, gone, lambda: self.join("Zoe")):
            tag = self.sync(self.ann)["tag"]
            change()
            self.assertIsNotNone(self.sync(self.ann, tag=tag)["rest"])

    #tablets delete their copies of scores that are no longer listed, so an unreadable folder must not look empty
    def test_a_missing_folder_is_not_an_empty_one(self):
        self.post(self.ben, self.mark(self.ben_id))
        os.rename(self.scores, self.scores + "-unplugged")
        got = self.sync(self.ann)
        self.assertIsNone(got["rest"]["scores"])
        self.assertIn("can't be found", got["rest"]["problem"])
        self.assertEqual(len(got["marks"]), 1)  # the rest goes on
        os.rename(self.scores + "-unplugged", self.scores)
        self.assertEqual(len(self.sync(self.ann, tag=got["tag"])["rest"]["scores"]), 2)

    def test_starts_again_if_the_server_was_restored_from_a_backup(self):
        self.post(self.ben, self.mark(self.ben_id))
        self.assertEqual(len(self.sync(self.ann, marks=500)["marks"]), 1)


class Setlists(ServerTest):
    SONG = {"id": "i1", "score": "s1", "note": "3 times", "from": None, "to": None}

    def put(self, as_, base, name="Gig", items=None, id_="set1"):
        r = self.http.put(f"/api/setlists/{id_}", json={"base": base, "name": name, "items": [self.SONG] if items is None else items}, headers=as_)
        return r.status_code, r.json.get("setlist", r.json.get("code"))

    def lists(self, as_):
        return self.rest(as_)["setlists"]

    def test_anyone_can_change_one_in_turn(self):
        status, made = self.put(self.ann, 0)
        self.assertEqual((status, made["rev"], made["author"]), (200, 1, self.ann_id))
        status, made = self.put(self.ben, 1, "Gig on Friday")
        self.assertEqual((status, made["rev"], made["author"]), (200, 2, self.ann_id))
        self.assertEqual([(s["name"], s["items"]) for s in self.lists(self.ann)], [("Gig on Friday", [self.SONG])])

    def test_a_change_made_on_an_old_version_is_not_taken(self):
        self.put(self.ann, 0)
        self.put(self.ben, 1, "Ben's")
        status, now = self.put(self.ann, 1, "Ann's")
        self.assertEqual((status, now["name"], now["rev"]), (409, "Ben's", 2))
        self.assertEqual(self.put(self.ann, 0, "Ann's")[0], 409)

    def test_sending_the_same_change_twice_is_fine(self):
        self.put(self.ann, 0)
        status, now = self.put(self.ann, 0)
        self.assertEqual((status, now["rev"]), (200, 1))

    def test_deleting(self):
        self.put(self.ann, 0)
        delete = lambda as_: self.http.delete("/api/setlists/set1", headers=as_).status_code
        self.assertEqual([delete(self.ben), delete(self.lee), delete(self.ann)], [403, 200, 200])
        self.assertEqual(self.lists(self.ann), [])
        self.assertEqual(self.put(self.ben, 1), (409, None))  # he was changing it meanwhile

    def test_bad_setlists(self):
        for items in (None, "x", [None], [{}], [{**self.SONG, "id": "a b"}], [{**self.SONG, "from": 0}], [{**self.SONG, "note": 5}], [self.SONG] * 301):
            with self.subTest(items if items is None or len(items) < 9 else "many"):
                r = self.http.put("/api/setlists/set1", json={"base": 0, "name": "x", "items": items}, headers=self.ann)
                self.assertEqual(r.status_code, 400)
        self.assertEqual([self.put(self.ann, 0, n)[0] for n in ("", "  ", "x" * 81, None)], [400] * 4)
        self.assertEqual(self.http.put("/api/setlists/set1", json=[1], headers=self.ann).status_code, 400)

    def test_groups_do_not_see_each_other(self):
        zoe, _ = self.join("Zoe", self.store.create_group("Other")["join_code"])
        self.put(self.ann, 0)
        self.assertEqual(self.lists(zoe), [])
        self.assertEqual(self.http.delete("/api/setlists/set1", headers=zoe).status_code, 200)
        self.assertEqual(len(self.lists(self.ann)), 1)

    #what Band PDF Manager will supply: its concerts, with each player's own part of each score
    def test_linked_setlists_are_each_members_own(self):
        concert = {"id": "c1", "name": "Christmas 2026", "score_ids": ["sleigh", "nutcracker"]}
        parts = {"sleigh": {"Ann": "sleigh-trumpet1", "Ben": "sleigh-tuba"}, "nutcracker": {"Ann": "nut-trumpet1"}}

        def linked(member):
            return [{"id": concert["id"], "name": concert["name"], "source": "Band PDF Manager", "items": [
                {"id": s, "score": parts[s].get(member["name"]), "note": "" if member["name"] in parts[s] else f"{s}: no part for you"}
                for s in concert["score_ids"]]}]
        http = create_app(self.store, self.library, linked=linked).test_client()
        get = lambda as_: self.sync(as_, http=http)["rest"]["linked"][0]
        self.assertEqual([i["score"] for i in get(self.ann)["items"]], ["sleigh-trumpet1", "nut-trumpet1"])
        self.assertEqual([(i["score"], i["note"]) for i in get(self.ben)["items"]], [("sleigh-tuba", ""), (None, "nutcracker: no part for you")])
        self.assertEqual(get(self.ann)["items"][0]["from"], None)


class Library(ServerTest):
    def test_list_and_open(self):
        listed = self.rest(self.ann)["scores"]
        self.assertEqual([(s["folder"], s["title"]) for s in listed], [("Jigs", "The Cobbler"), ("Reels", "Red Haired Boy")])
        r = self.http.get(f"/api/scores/{listed[0]['id']}/file", headers=self.ann)
        self.assertEqual((r.data, r.headers["X-Edition"], r.headers["X-Size"]), (b"%PDF-cobbler", listed[0]["edition"], "12"))
        r.close()
        self.assertEqual(self.http.get("/api/scores/nope/file", headers=self.ann).status_code, 404)

    def test_a_score_keeps_its_id_when_renamed_moved_or_replaced(self):
        cobbler = self.titles()["The Cobbler"]
        os.rename(os.path.join(self.scores, "Jigs/The Cobbler.pdf"), os.path.join(self.scores, "Cobbler.pdf"))
        self.assertEqual(self.titles()["Cobbler"], cobbler)
        self.write("Cobbler.pdf", b"%PDF-a new edition")
        self.assertEqual(self.titles()["Cobbler"], cobbler)
        os.remove(os.path.join(self.scores, "Cobbler.pdf"))
        self.assertEqual(list(self.titles()), ["Red Haired Boy"])
        self.write("Cobbler.pdf", b"%PDF-a new edition")
        self.assertEqual(self.titles()["Cobbler"], cobbler)

    def test_two_copies_are_two_scores(self):
        self.write("Gig/The Cobbler.pdf", b"%PDF-cobbler")
        self.assertEqual(len({s["id"] for s in self.rest(self.ann)["scores"]}), 3)

    def test_files_outside_the_folder_are_not_served(self):
        with open(os.path.join(self.folder.name, "secret.pdf"), "wb") as f:
            f.write(b"%PDF-secret")
        try:
            os.symlink(os.path.join(self.folder.name, "secret.pdf"), os.path.join(self.scores, "link.pdf"))
        except OSError:
            self.skipTest("no symbolic links here")
        self.assertEqual(self.http.get(f"/api/scores/{self.titles()['link']}/file", headers=self.ann).status_code, 404)


if __name__ == "__main__":
    unittest.main()
