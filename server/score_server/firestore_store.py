"""The same store as store.py, in Firestore, for when the server is hosted (hosted.py). rules.py decides for both, and
the same tests run on both (tests/test_server.py with SCORE_STORE=firestore).

    groups/<id>                 name, plan, folder, codes, seq, version
    groups/<id>/members/<id>    name, role, joined_at
    groups/<id>/marks/<id>      author, rev, device, removed, score, seq, and the whole mark as JSON text
    groups/<id>/scores/<id>     title, folder, edition, size, removed: the scores the app keeps itself (own.py)
    groups/<id>/setlists/<id>   name, author, rev, made_at, and the items as JSON text
    codes/<code>                the group a code joins, and as what
    tokens/<hash of a token>    the member whose device holds it

Firestore charges for each document read, and devices ask every few seconds. When nothing has changed, one request
costs one read: the group. That is what its `seq` and `version` are for.
"""
import json
import re
import secrets
import threading
import time

from google.cloud import firestore
from google.cloud.firestore_v1.base_query import FieldFilter

from .rules import LEADER, MEMBER, new_group, take_mark, take_setlist
from .store import PAGE, compact, hash_token, page

CODE = re.compile(r"[A-Z0-9-]{1,64}")
REMEMBER = 60  # seconds a server remembers whose token it is. Someone taken out of a group is out within this time
TOGETHER = 4_000_000  # bytes of marks stored at once: Firestore takes up to 10 MB


class FirestoreStore:
    def __init__(self, project=None, database="(default)"):
        self._db = firestore.Client(project=project, database=database)
        self._tokens, self._lock = {}, threading.Lock()

    def close(self):
        self._db.close()

    def _group(self, group_id):
        return self._db.collection("groups").document(group_id)

    def _transaction(self, change):
        return firestore.transactional(change)(self._db.transaction(max_attempts=10))

    # ---- groups and members ----

    def create_group(self, name, folder=None):
        group = new_group(name, folder)
        batch = self._db.batch()
        batch.create(self._group(group["id"]), {**{k: v for k, v in group.items() if k != "id"},
                                                "seq": 0, "version": 0, "made_at": time.time()})
        self._add_codes(batch, group)
        batch.commit()
        return self.get_group(group["id"])

    def _add_codes(self, batch, group):
        for code, role in ((group["join_code"], MEMBER), (group["leader_code"], LEADER)):
            batch.create(self._db.collection("codes").document(code), {"group_id": group["id"], "role": role})

    def get_group(self, group_id):
        snap = self._group(group_id).get()
        return {"id": group_id, **snap.to_dict()} if snap.exists else None

    def groups(self):
        return [{"id": s.id, **s.to_dict()} for s in self._db.collection("groups").order_by("made_at").stream()]

    def update_group(self, group_id, **changes):
        """Any of name, folder and members_add, and new codes: both of them, or neither. With nothing, it only says
        that something has changed."""
        batch = self._db.batch()
        if "join_code" in changes:
            old = self.get_group(group_id)
            for code in (old["join_code"], old["leader_code"]):
                batch.delete(self._db.collection("codes").document(code))
            self._add_codes(batch, {"id": group_id, **changes})
        batch.update(self._group(group_id), {**changes, "version": firestore.Increment(1)})
        batch.commit()
        return self.get_group(group_id)

    def join(self, code, name):
        code = code.strip().upper()
        found = self._db.collection("codes").document(code).get() if CODE.fullmatch(code) else None
        if not found or not found.exists:
            return None
        token = secrets.token_urlsafe(32)
        member = {"id": secrets.token_hex(8), **found.to_dict(), "name": name}
        batch = self._db.batch()
        batch.create(self._group(member["group_id"]).collection("members").document(member["id"]),
                     {"name": name, "role": member["role"], "joined_at": time.time()})
        batch.create(self._db.collection("tokens").document(hash_token(token)), member)
        batch.update(self._group(member["group_id"]), {"version": firestore.Increment(1)})
        batch.commit()
        return member, token

    def member_with_token(self, token):
        key, now = hash_token(token), time.monotonic()
        with self._lock:
            member, until = self._tokens.get(key, (None, 0))
            if until > now:
                return dict(member)
        snap = self._db.collection("tokens").document(key).get()
        if not snap.exists:
            return None
        with self._lock:
            if len(self._tokens) > 5000:
                self._tokens.clear()
            self._tokens[key] = (snap.to_dict(), now + REMEMBER)
        return snap.to_dict()

    def members(self, group_id):
        found = self._group(group_id).collection("members").order_by("joined_at").stream()
        return [{"id": s.id, "name": s.get("name"), "role": s.get("role")} for s in found]

    # ---- the scores the app keeps itself. Whoever changes them calls update_group afterwards (library.py) ----

    def kept_scores(self, group_id):
        return [{"id": s.id, **s.to_dict()} for s in self._group(group_id).collection("scores").stream()]

    def keep_score(self, group_id, score):
        self._group(group_id).collection("scores").document(score["id"]).set(
            {**{k: v for k, v in score.items() if k != "id"}, "removed": False})

    def change_kept_scores(self, group_id, ids, **changes):
        scores = self._group(group_id).collection("scores")
        there = [s.reference for s in self._db.get_all([scores.document(i) for i in ids]) if s.exists]
        for at in range(0, len(there), 400):
            batch = self._db.batch()
            for ref in there[at:at + 400]:
                batch.update(ref, changes)
            batch.commit()

    # ---- marks ----

    def marks_since(self, group_id, seq, limit=PAGE):
        found = (self._group(group_id).collection("marks").where(filter=FieldFilter("seq", ">", seq))
                 .order_by("seq").limit(limit))
        return page([s.to_dict() for s in found.stream()], seq, limit)

    def put_marks(self, member, marks):
        refused, some, size = {}, [], 0
        for mark in marks:
            length = len(compact(mark))
            if some and (size + length > TOGETHER or len(some) == 200):
                refused.update(self._put_some(member, some))
                some, size = [], 0
            some.append(mark)
            size += length
        if some:
            refused.update(self._put_some(member, some))
        return refused

    def _put_some(self, member, marks):
        group = self._group(member["group_id"])
        refs = {m["id"]: group.collection("marks").document(m["id"]) for m in marks}

        def change(transaction):
            refused, writes = {}, {}
            # reading the group first makes changes in one group queue up, so that no number is given out twice
            seq = group.get(transaction=transaction).get("seq")
            now = {s.id: s.to_dict() for s in self._db.get_all(list(refs.values()), transaction=transaction) if s.exists}
            for mark in marks:
                stored, reason = take_mark(member, now.get(mark["id"]), mark)
                if reason:
                    refused[mark["id"]] = reason
                if stored:
                    seq += 1
                    kept = stored["mark"]
                    now[kept["id"]] = writes[kept["id"]] = {
                        **{k: kept[k] for k in ("author", "rev", "device", "score")}, "removed": stored["removed"],
                        "seq": seq, "mark": compact(kept)}
            for mark_id, data in writes.items():
                transaction.set(refs[mark_id], data)
            if writes:
                transaction.update(group, {"seq": seq})
            return refused

        return self._transaction(change)

    # ---- setlists ----

    def setlists(self, group_id):
        found = self._group(group_id).collection("setlists").order_by("made_at").stream()
        return [self._setlist(s) for s in found]

    @staticmethod
    def _setlist(snap):
        d = snap.to_dict()
        return {"id": snap.id, "name": d["name"], "author": d["author"], "rev": d["rev"], "items": json.loads(d["items"])}

    def put_setlist(self, member, setlist_id, base, name, items):
        group = self._group(member["group_id"])
        ref = group.collection("setlists").document(setlist_id)

        def change(transaction):
            snap = ref.get(transaction=transaction)
            now = self._setlist(snap) if snap.exists else None
            verdict = take_setlist(now, base, name, items)
            if verdict != "store":
                return now, verdict == "same"
            made = {"name": name, "author": now["author"] if now else member["id"], "rev": base + 1}
            transaction.set(ref, {**made, "items": compact(items), "made_at": snap.get("made_at") if now else time.time()})
            transaction.update(group, {"version": firestore.Increment(1)})
            return {"id": setlist_id, **made, "items": items}, True

        return self._transaction(change)

    def delete_setlist(self, member, setlist_id):
        group = self._group(member["group_id"])
        ref = group.collection("setlists").document(setlist_id)

        def change(transaction):
            snap = ref.get(transaction=transaction)
            if not snap.exists:
                return True
            if snap.get("author") != member["id"] and member["role"] != LEADER:
                return False
            transaction.delete(ref)
            transaction.update(group, {"version": firestore.Increment(1)})
            return True

        return self._transaction(change)
