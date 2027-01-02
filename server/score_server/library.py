"""Where a group's scores come from. This one reads a folder on this computer, drive.py reads one in Google Drive, and
own.py keeps them itself.

A library needs two methods. `group` is the group's record (store.get_group):

    scores(group)           -> [{"id", "title", "folder", "part", "edition", "size"}]
    open(group, score_id)   -> (a file open for reading, its edition, its size), or None if the group has no such score

If it can't find out, it raises LibraryError with a reason that members can read. It must never answer with a shorter
list instead: tablets delete their copies of scores that are no longer listed.

    can(group)              -> {"add": whether scores can be added here, "sort": whether they can be moved}

One that can sort has move(group, ids, folder), rename(group, id, title), remove(group, ids), restore(group, ids) and
removed(group). One that can add has keep_piece and add (own.py). A collection is a folder: its path is its name. The
API bumps the group's version after any of these, which is how a list that is remembered is known to be out of date.
"""
import hashlib
import os
import secrets
import threading
import time


class LibraryError(Exception):
    pass


class FolderLibrary:
    LOOK_AGAIN_AFTER = 10  # seconds

    def __init__(self, store, root):
        self.store, self.root = store, os.path.realpath(root)
        self._lock = threading.Lock()
        self._looked = {}

    def scores(self, group):
        self._look(group["id"])
        return in_order(self._describe(s) for s in self.store.scores(group["id"]))

    def open(self, group, score_id):
        self._look(group["id"])
        found = next((s for s in self.store.scores(group["id"]) if s["id"] == score_id), None)
        if not found:
            return None
        path = os.path.realpath(os.path.join(self.root, *found["path"].split("/")))
        if os.path.commonpath([path, self.root]) != self.root:
            return None
        try:
            return open(path, "rb"), found["edition"], found["size"]
        except OSError:
            return None

    #on this computer, scores are added and sorted by adding and moving the files
    def can(self, group):
        return {"add": False, "sort": False}

    @staticmethod
    def _describe(s):
        folder, _, name = s["path"].rpartition("/")
        return {"id": s["id"], "title": os.path.splitext(name)[0], "folder": folder, "part": None,
                "edition": s["edition"], "size": s["size"]}

    def _look(self, group_id):
        # a drive that isn't plugged in looks like an empty folder
        if not os.path.isdir(self.root):
            raise LibraryError("The group's folder of scores can't be found on the server's computer.")
        with self._lock:
            if time.monotonic() - self._looked.get(group_id, -1e9) > self.LOOK_AGAIN_AFTER:
                self.refresh(group_id)
                self._looked[group_id] = time.monotonic()

    #match the folder with what is known. A score keeps its id, and so its marks, when its file is renamed, moved
    #or replaced by a new edition (though not when it is moved and changed at once)
    def refresh(self, group_id):
        known = self.store.scores(group_id, present=False)
        by_path = {s["path"]: s for s in known}
        found, new = [], []
        for path, full in self._pdfs():
            try:
                stat = os.stat(full)
                old = by_path.get(path)
                if old and (old["size"], old["mtime"]) == (stat.st_size, stat.st_mtime):
                    found.append(old)
                    continue
                entry = {"path": path, "size": stat.st_size, "mtime": stat.st_mtime, "edition": _hash_file(full)}
            except OSError:
                continue  # being written or deleted; it will be seen next time
            if old:
                found.append({**entry, "id": old["id"]})
            else:
                new.append(entry)
        taken = {s["id"] for s in found}
        for entry in new:
            moved = next((s for s in known if s["edition"] == entry["edition"] and s["id"] not in taken), None)
            entry["id"] = moved["id"] if moved else secrets.token_hex(8)
            taken.add(entry["id"])
            found.append(entry)
        self.store.save_scores(group_id, found)

    def _pdfs(self):
        def unreadable(error):
            raise LibraryError(f"Part of the group's folder can't be read: {os.path.basename(error.filename or '')}")
        for folder, folders, files in os.walk(self.root, onerror=unreadable):
            folders[:] = sorted(f for f in folders if not f.startswith((".", "_")))
            for name in sorted(files):
                if name.lower().endswith(".pdf") and not name.startswith("."):
                    full = os.path.join(folder, name)
                    yield os.path.relpath(full, self.root).replace(os.sep, "/"), full


def in_order(scores):
    return sorted(scores, key=lambda s: (s["folder"].lower(), s["title"].lower()))


def _hash_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while piece := f.read(1 << 20):
            h.update(piece)
    return h.hexdigest()[:24]
