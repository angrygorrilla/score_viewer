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

from .rules import LEADER, MEMBER, new_group, take_mark, take_setlist

SCHEMA = """
CREATE TABLE IF NOT EXISTS groups (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    plan        TEXT NOT NULL DEFAULT 'free', -- nothing depends on this yet; it is here for paid groups
    join_code   TEXT NOT NULL UNIQUE,
    leader_code TEXT NOT NULL UNIQUE,
    folder      TEXT,                         -- its Google Drive folder, if its scores come from one (drive.py)
    members_add INTEGER NOT NULL DEFAULT 0,   -- 1 if everyone may add scores, and not only the leader
    seq         INTEGER NOT NULL DEFAULT 0,   -- goes up by one with every mark stored
    version     INTEGER NOT NULL DEFAULT 0    -- goes up with every change to its members or setlists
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
CREATE TABLE IF NOT EXISTS kept_scores (      -- scores the app keeps itself (own.py)
    group_id TEXT NOT NULL REFERENCES groups (id),
    id       TEXT NOT NULL,
    title    TEXT NOT NULL,
    folder   TEXT NOT NULL,
    edition  TEXT NOT NULL,
    size     INTEGER NOT NULL,
    removed  INTEGER NOT NULL DEFAULT 0,      -- 1 once taken out of the group. It can be put back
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


def hash_token(token):
    return hashlib.sha256(token.encode()).hexdigest()


def compact(value):
    return json.dumps(value, separators=(",", ":"))


PAGE = 1000  # marks
PAGE_BYTES = 8_000_000  # Cloud Run sends at most 32 MB in one answer


def page(rows, since, limit):
    """Stored marks as one answer: (marks, the last one's number, whether there are more)."""
    marks, size = [], 0
    for r in rows:
        if marks and size + len(r["mark"]) > PAGE_BYTES:
            return marks, since, True
        size += len(r["mark"])
        marks.append({**json.loads(r["mark"]), **({"removed": True} if r["removed"] else {})})
        since = r["seq"]
    return marks, since, len(rows) == limit


class Store:
    def __init__(self, path):
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        self._db.execute("PRAGMA journal_mode = WAL")
        self._db.executescript(SCHEMA)
        have = {c["name"] for c in self._db.execute("PRAGMA table_info(groups)")}
        for column, kind in (("folder", "TEXT"), ("version", "INTEGER NOT NULL DEFAULT 0"),
                             ("members_add", "INTEGER NOT NULL DEFAULT 0")):  # made before these were
            if column not in have:
                self._db.execute(f"ALTER TABLE groups ADD COLUMN {column} {kind}")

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

    def create_group(self, name, folder=None):
        group = new_group(name, folder)
        with self._change() as db:
            db.execute("INSERT INTO groups (id, name, plan, folder, join_code, leader_code) "
                       "VALUES (:id, :name, :plan, :folder, :join_code, :leader_code)", group)
        return self.get_group(group["id"])

    def get_group(self, group_id):
        return self._row("SELECT * FROM groups WHERE id = ?", group_id)

    def groups(self):
        return self._rows("SELECT * FROM groups ORDER BY rowid")

    def update_group(self, group_id, **changes):
        """Any of name, folder and members_add, and new codes: both of them, or neither. With nothing, it only says
        that something has changed."""
        with self._change() as db:
            for column in ("name", "folder", "members_add", "join_code", "leader_code"):
                if column in changes:
                    db.execute(f"UPDATE groups SET {column} = ? WHERE id = ?", (changes[column], group_id))
            self._changed(db, group_id)
        return self.get_group(group_id)

    @staticmethod
    def _changed(db, group_id):
        db.execute("UPDATE groups SET version = version + 1 WHERE id = ?", (group_id,))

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
                       {**member, "token_hash": hash_token(token), "joined_at": time.time()})
            self._changed(db, group["id"])
        return member, token

    def member_with_token(self, token):
        return self._row("SELECT id, group_id, name, role FROM members WHERE token_hash = ?", hash_token(token))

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

    #the ones the app keeps itself. Whoever changes them calls update_group afterwards (library.py)
    def kept_scores(self, group_id):
        return [{**r, "removed": bool(r["removed"])} for r in
                self._rows("SELECT id, title, folder, edition, size, removed FROM kept_scores WHERE group_id = ?", group_id)]

    def keep_score(self, group_id, score):
        with self._change() as db:
            db.execute("INSERT OR REPLACE INTO kept_scores VALUES (:group_id, :id, :title, :folder, :edition, :size, 0)",
                       {**score, "group_id": group_id})

    def change_kept_scores(self, group_id, ids, **changes):
        columns = [c for c in ("title", "folder", "edition", "size", "removed") if c in changes]
        with self._change() as db:
            db.executemany(f"UPDATE kept_scores SET {', '.join(f'{c} = ?' for c in columns)} WHERE group_id = ? AND id = ?",
                           [(*(changes[c] for c in columns), group_id, i) for i in ids])

    # ---- marks ----

    #(marks, the last one's number, whether there are more)
    def marks_since(self, group_id, seq, limit=PAGE):
        rows = self._rows("SELECT seq, removed, mark FROM marks WHERE group_id = ? AND seq > ? ORDER BY seq LIMIT ?",
                          group_id, seq, limit)
        return page(rows, seq, limit)

    def put_marks(self, member, marks):
        """Store shared marks that a member sent, by the rules in take_mark. Returns {id: reason} for any refused."""
        group_id, refused = member["group_id"], {}
        with self._change() as db:
            seq = db.execute("SELECT seq FROM groups WHERE id = ?", (group_id,)).fetchone()["seq"]
            for mark in marks:
                old = db.execute("SELECT author, rev, device, removed, score FROM marks WHERE group_id = ? AND id = ?",
                                 (group_id, mark["id"])).fetchone()
                stored, reason = take_mark(member, old, mark)
                if reason:
                    refused[mark["id"]] = reason
                if stored:
                    seq += 1
                    kept = stored["mark"]
                    db.execute("INSERT OR REPLACE INTO marks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                               (group_id, kept["id"], kept["score"], kept["author"], kept["rev"], kept["device"],
                                int(stored["removed"]), seq, compact(kept)))
            db.execute("UPDATE groups SET seq = ? WHERE id = ?", (seq, group_id))
        return refused

    # ---- setlists ----

    def setlists(self, group_id):
        return [{**r, "items": json.loads(r["items"])}
                for r in self._rows("SELECT id, name, author, rev, items FROM setlists WHERE group_id = ? ORDER BY rowid", group_id)]

    def put_setlist(self, member, setlist_id, base, name, items):
        """Store a setlist by the rules in take_setlist. Returns (it as it is now, whether this change is in it)."""
        group_id = member["group_id"]
        with self._change() as db:
            now = db.execute("SELECT name, author, rev, items FROM setlists WHERE group_id = ? AND id = ?",
                             (group_id, setlist_id)).fetchone()
            verdict = take_setlist({**dict(now), "items": json.loads(now["items"])} if now else None, base, name, items)
            if verdict == "store":
                db.execute("INSERT INTO setlists VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (group_id, id) "
                           "DO UPDATE SET name = excluded.name, rev = excluded.rev, items = excluded.items",
                           (group_id, setlist_id, name, now["author"] if now else member["id"], base + 1, compact(items)))
                self._changed(db, group_id)
        return next((s for s in self.setlists(group_id) if s["id"] == setlist_id), None), verdict != "refuse"

    #only its author or the leader. Returns False if it is someone else's; one that is gone already is fine
    def delete_setlist(self, member, setlist_id):
        with self._change() as db:
            now = db.execute("SELECT author FROM setlists WHERE group_id = ? AND id = ?",
                             (member["group_id"], setlist_id)).fetchone()
            if now and now["author"] != member["id"] and member["role"] != LEADER:
                return False
            db.execute("DELETE FROM setlists WHERE group_id = ? AND id = ?", (member["group_id"], setlist_id))
            self._changed(db, member["group_id"])
        return True
