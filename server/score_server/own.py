"""Scores that the app keeps itself, so that a group needs no Google Drive. See library.py for what a library is.

The PDFs are in a bucket or a folder (files.py), and the list of them is in the store with the group's marks. Nothing is
ever deleted from here: a score that is taken out is only marked as removed, and an older version stays where it is.
"""
import io
import secrets
import threading

from .library import LibraryError, in_order

PIECE = 8 * 1024 * 1024  # scores arrive in pieces, because Cloud Run refuses a request over 32 MB
PIECES = 25  # so 200 MB at most


class OwnLibrary:
    def __init__(self, store, files):
        self.store, self.files = store, files
        self._lists, self._lock = {}, threading.Lock()

    #the group's version goes up with every change, so the list is read from the database only then
    def _all(self, group):
        with self._lock:
            version, rows = self._lists.get(group["id"], (None, None))
        if version != group["version"]:
            rows = self.store.kept_scores(group["id"])
            with self._lock:
                self._lists[group["id"]] = (group["version"], rows)
        return rows

    def scores(self, group):
        return in_order({**{k: s[k] for k in ("id", "title", "folder", "edition", "size")}, "part": None}
                        for s in self._all(group) if not s["removed"])

    def open(self, group, score_id):
        found = next((s for s in self._all(group) if s["id"] == score_id and not s["removed"]), None)
        f = found and self.files.open(self._name(group, score_id, found["edition"]))
        if found and not f:
            raise LibraryError("This score's PDF can't be found.")
        return (f, found["edition"], found["size"]) if f else None

    def can(self, group):
        return {"add": True, "sort": True}

    @staticmethod
    def _name(group, score_id, edition):
        return f"groups/{group['id']}/{score_id}/{edition}.pdf"

    @staticmethod
    def _piece(group, member_id, upload, n):
        return f"uploads/{group['id']}/{member_id}/{upload}/{n}"

    def keep_piece(self, group, member_id, upload, n, data):
        self.files.put(self._piece(group, member_id, upload, n), io.BytesIO(data), len(data))

    def add(self, group, member_id, upload, pieces, size, title, folder, replace=None):
        """Make a score of the pieces, or a new version of the score `replace`. Returns {"id", "edition"}."""
        if replace and not any(s["id"] == replace and not s["removed"] for s in self._all(group)):
            raise LibraryError("The score to replace isn't in the group any more.")
        score_id, edition = replace or secrets.token_hex(12), secrets.token_hex(12)
        names = [self._piece(group, member_id, upload, n) for n in range(pieces)]
        if self.files.join(names, self._name(group, score_id, edition)) != size:
            raise LibraryError("The score didn't arrive whole. Add it again.")
        if replace:
            self.store.change_kept_scores(group["id"], [score_id], edition=edition, size=size)
        else:
            self.store.keep_score(group["id"], {"id": score_id, "title": title, "folder": folder, "edition": edition, "size": size})
        try:
            self.files.delete(names)
        except LibraryError:
            pass  # the bucket clears old pieces away itself
        return {"id": score_id, "edition": edition}

    def move(self, group, ids, folder):
        self.store.change_kept_scores(group["id"], ids, folder=folder)

    def rename(self, group, score_id, title):
        self.store.change_kept_scores(group["id"], [score_id], title=title)

    def remove(self, group, ids):
        self.store.change_kept_scores(group["id"], ids, removed=True)

    def removed(self, group):
        return in_order({"id": s["id"], "title": s["title"], "folder": s["folder"]} for s in self._all(group) if s["removed"])

    def restore(self, group, ids):
        self.store.change_kept_scores(group["id"], ids, removed=False)

    def copy_in(self, group, library, until):
        """Copy a group's scores here from another library, as the same scores, so that their marks stay with them.
        Stops once until() is true. Returns how many are left to copy."""
        here = {s["id"]: s for s in self.store.kept_scores(group["id"])}
        wanted = library.scores(group)
        left = [s for s in wanted if s["id"] not in here or here[s["id"]]["edition"] != s["edition"]]
        while left and not until():
            s = left.pop(0)
            opened = library.open(group, s["id"])
            if not opened:
                continue  # it has just been taken out
            f, edition, size = opened
            with f:
                self.files.put(self._name(group, s["id"], edition), f, size)
            self.store.keep_score(group["id"], {**{k: s[k] for k in ("id", "title", "folder")}, "edition": edition, "size": size})
        if not left:
            for s in wanted:  # anything renamed or moved since an earlier try
                had = here.get(s["id"])
                if had and (had["title"], had["folder"], had["removed"]) != (s["title"], s["folder"], False):
                    self.store.change_kept_scores(group["id"], [s["id"]], title=s["title"], folder=s["folder"], removed=False)
            gone = [i for i, s in here.items() if not s["removed"] and i not in {w["id"] for w in wanted}]
            if gone:
                self.store.change_kept_scores(group["id"], gone, removed=True)
        return len(left)
