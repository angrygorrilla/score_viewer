"""What the server remembers, in SQLite: groups, their members, their scores and the marks members have shared.

Every row belongs to a group and every call names one, so one server can hold many groups without mixing them.
"""
import hashlib
import json
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager

LEADER, MEMBER = "leader", "member"

SCHEMA = """
CREATE TABLE IF NOT EXISTS groups (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    plan        TEXT NOT NULL DEFAULT 'free', -- nothing depends on this yet; it is here for paid groups
    join_code   TEXT NOT NULL UNIQUE,
    leader_code TEXT NOT NULL UNIQUE,
    seq         INTEGER NOT NULL DEFAULT 0    -- goes up by one with every mark stored
);
CREATE TABLE IF NOT EXISTS members (
    id         TEXT PRIMARY KEY,
    group_id   TEXT NOT NULL REFERENCES groups (id),
    name       TEXT NOT NULL,
    role       TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,          -- the token itself is only on the member's device
    joined_at  REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS scores (
    group_id TEXT NOT NULL REFERENCES groups (id),
    id       TEXT NOT NULL,
    path     TEXT NOT NULL,                   -- within the group's folder
    edition  TEXT NOT NULL,                   -- hash of the file
    size     INTEGER NOT NULL,
    mtime    REAL NOT NULL,
    present  INTEGER NOT NULL,                -- 0 once the file is gone; its marks are kept in case it returns
    PRIMARY KEY (group_id, id)
);
CREATE TABLE IF NOT EXISTS marks (
    group_id TEXT NOT NULL REFERENCES groups (id),
    id       TEXT NOT NULL,
    score    TEXT NOT NULL,
    author   TEXT NOT NULL,
    rev      INTEGER NOT NULL,
    device   TEXT NOT NULL,
    removed  INTEGER NOT NULL DEFAULT 0,      -- 1 once the leader has taken it down, which is final
    seq      INTEGER NOT NULL,
    mark     TEXT NOT NULL,                   -- the rest, as JSON
    PRIMARY KEY (group_id, id)
);
CREATE INDEX IF NOT EXISTS marks_by_seq ON marks (group_id, seq);
CREATE TABLE IF NOT EXISTS setlists (
    group_id TEXT NOT NULL REFERENCES groups (id),
    id       TEXT NOT NULL,
    name     TEXT NOT NULL,
    author   TEXT NOT NULL,
    rev      INTEGER NOT NULL,                -- goes up by one with every change
    items    TEXT NOT NULL,                   -- JSON, in playing order
    PRIMARY KEY (group_id, id)
);
"""


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


#easy to read out and type: no letters that look like digits
def _code(length):
    return "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(length))


class Store:
    def __init__(self, path):
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        self._db.execute("PRAGMA journal_mode = WAL")
        self._db.executescript(SCHEMA)

    def close(self):
        self._db.close()

    @contextmanager
    def _change(self):
        with self._lock:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                yield self._db
            except BaseException:
                self._db.execute("ROLLBACK")
                raise
            self._db.execute("COMMIT")

    def _rows(self, sql, *args):
        with self._lock:
            return [dict(r) for r in self._db.execute(sql, args)]

    def _row(self, sql, *args):
        return next(iter(self._rows(sql, *args)), None)

    # ---- groups and members ----

    def create_group(self, name):
        group = {"id": secrets.token_hex(8), "name": name, "join_code": _code(8), "leader_code": _code(12)}
        with self._change() as db:
            db.execute("INSERT INTO groups (id, name, join_code, leader_code) VALUES (:id, :name, :join_code, :leader_code)",
                       group)
        return self.get_group(group["id"])

    def get_group(self, group_id):
        return self._row("SELECT * FROM groups WHERE id = ?", group_id)

    def first_group(self):
        return self._row("SELECT * FROM groups ORDER BY rowid LIMIT 1")

    #returns (member, token), or None if no group has this code
    def join(self, code, name):
        code = code.strip().upper()
        group = self._row("SELECT * FROM groups WHERE join_code = ? OR leader_code = ?", code, code)
        if not group:
            return None
        token = secrets.token_urlsafe(32)
        member = {"id": secrets.token_hex(8), "group_id": group["id"], "name": name,
                  "role": LEADER if code == group["leader_code"] else MEMBER}
        with self._change() as db:
            db.execute("INSERT INTO members VALUES (:id, :group_id, :name, :role, :token_hash, :joined_at)",
                       {**member, "token_hash": _hash(token), "joined_at": time.time()})
        return member, token

    def member_with_token(self, token):
        return self._row("SELECT id, group_id, name, role FROM members WHERE token_hash = ?", _hash(token))

    def members(self, group_id):
        return self._rows("SELECT id, name, role FROM members WHERE group_id = ? ORDER BY joined_at", group_id)

    # ---- scores ----

    def scores(self, group_id, present=True):
        return self._rows("SELECT * FROM scores WHERE group_id = ?" + (" AND present = 1" if present else ""), group_id)

    def save_scores(self, group_id, scores):
        with self._change() as db:
            db.execute("UPDATE scores SET present = 0 WHERE group_id = ?", (group_id,))
            db.executemany("INSERT OR REPLACE INTO scores VALUES (:group_id, :id, :path, :edition, :size, :mtime, 1)",
                           [{**s, "group_id": group_id} for s in scores])

    # ---- marks ----

    def marks_since(self, group_id, seq, limit=2000):
        rows = self._rows("SELECT seq, removed, mark FROM marks WHERE group_id = ? AND seq > ? ORDER BY seq LIMIT ?",
                          group_id, seq, limit)
        marks = [{**json.loads(r["mark"]), **({"removed": True} if r["removed"] else {})} for r in rows]
        return marks, rows[-1]["seq"] if rows else seq, len(rows) == limit

    def put_mark(self, member, mark):
        """Store one shared mark. Returns None if the group now has it, or a reason why not.

        The author's newest version wins. The leader may also take down anyone's mark, and that is final.
        """
        group_id = member["group_id"]
        with self._change() as db:
            old = db.execute("SELECT author, rev, device, removed, score FROM marks WHERE group_id = ? AND id = ?",
                             (group_id, mark["id"])).fetchone()
            if old and old["removed"]:
                return "removed"
            mine = member["id"] == (old["author"] if old else mark["author"])
            taking_down = bool(old) and not mine and member["role"] == LEADER and mark["deleted"]
            if not mine and not taking_down:
                return "not_yours"
            if old and not taking_down and (mark["rev"], mark["device"]) <= (old["rev"], old["device"]):
                return None
            # what belongs to the mark's history is not for a later version to change
            author = old["author"] if old else member["id"]
            score = old["score"] if old else mark["score"]
            kept = {**mark, "author": author, "score": score}
            if mark["deleted"]:
                kept["content"] = None
            db.execute("UPDATE groups SET seq = seq + 1 WHERE id = ?", (group_id,))
            seq = db.execute("SELECT seq FROM groups WHERE id = ?", (group_id,)).fetchone()["seq"]
            db.execute("INSERT OR REPLACE INTO marks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                       (group_id, mark["id"], score, author, mark["rev"], mark["device"], int(taking_down), seq,
                        json.dumps(kept, separators=(",", ":"))))
        return None

    # ---- setlists ----

    def setlists(self, group_id):
        return [{**r, "items": json.loads(r["items"])}
                for r in self._rows("SELECT id, name, author, rev, items FROM setlists WHERE group_id = ? ORDER BY rowid", group_id)]

    def put_setlist(self, member, setlist_id, base, name, items):
        """Store a setlist that was changed from version `base` (0 for a new one).

        Any member may change any of them, so two people can change one at once. Returns (the setlist as it is now,
        whether this change is in it). When it isn't, someone else got there first.
        """
        group_id = member["group_id"]
        stored = json.dumps(items, separators=(",", ":"))
        with self._change() as db:
            now = db.execute("SELECT name, author, rev, items FROM setlists WHERE group_id = ? AND id = ?",
                             (group_id, setlist_id)).fetchone()
            # sent before, when the answer got lost on the way back
            same = bool(now) and (now["name"], now["items"]) == (name, stored)
            taken = same or (now["rev"] if now else 0) == base
            if taken and not same:
                db.execute("INSERT INTO setlists VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (group_id, id) "
                           "DO UPDATE SET name = excluded.name, rev = excluded.rev, items = excluded.items",
                           (group_id, setlist_id, name, now["author"] if now else member["id"], base + 1, stored))
        return next((s for s in self.setlists(group_id) if s["id"] == setlist_id), None), taken

    #only its author or the leader. Returns False if it is someone else's; one that is gone already is fine
    def delete_setlist(self, member, setlist_id):
        with self._change() as db:
            now = db.execute("SELECT author FROM setlists WHERE group_id = ? AND id = ?",
                             (member["group_id"], setlist_id)).fetchone()
            if now and now["author"] != member["id"] and member["role"] != LEADER:
                return False
            db.execute("DELETE FROM setlists WHERE group_id = ? AND id = ?", (member["group_id"], setlist_id))
        return True
