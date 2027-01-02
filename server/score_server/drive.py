"""Scores from a Google Drive folder that the group's leader has shared with this server.

The server has a Google address of its own (a service account), and the leader shares one folder with it, as with a
person. So nobody signs in to Drive, and the server sees nothing else of anyone's. Shared as a Viewer, it can only read.
Shared as an Editor, it can also sort: move and rename scores, and make the folders they go in. It can't add any, since
Google gives service accounts no storage. A score keeps its Drive id, and so its marks, when its file is renamed, moved
or given a new version.
"""
import hashlib
import os
import re
import threading
import time

from .library import LibraryError, in_order

API = "https://www.googleapis.com/drive/v3/files"
SCOPE = "https://www.googleapis.com/auth/drive"  # only ever reaches what has been shared with the server
FOLDER, PDF = "application/vnd.google-apps.folder", "application/pdf"
FILE_ID = re.compile(r"[A-Za-z0-9_-]{10,200}")
LOOK_AGAIN_AFTER = 60  # seconds
GOOD_FOR = 6 * 3600  # seconds the last list is used for while Drive can't be reached
MAX_FOLDERS, MAX_SCORES = 1000, 10000
AT_ONCE = 30  # folders asked about in one request
TIMEOUT = (10, 60)
REMOVED = "_Removed"  # where scores that are taken out go. The list leaves out folders whose names begin with _


def folder_id(text):
    """The id in a folder's link, or the id itself. None if it is neither."""
    found = re.search(r"/folders/([A-Za-z0-9_-]{10,200})", text) or re.search(r"[?&]id=([A-Za-z0-9_-]{10,200})", text)
    return found[1] if found else text.strip() if FILE_ID.fullmatch(text.strip()) else None


def google_session():
    import google.auth
    from google.auth.transport.requests import AuthorizedSession
    credentials, _ = google.auth.default(scopes=[SCOPE])
    return AuthorizedSession(credentials)


class DriveLibrary:
    def __init__(self, session=None):
        self._session = session
        self._lists, self._locks, self._lock = {}, {}, threading.Lock()

    def scores(self, group):
        return list(self._list(group))

    def open(self, group, score_id):
        # only what is in this group's folder: the server can read other groups' folders too
        found = next((s for s in self._list(group) if s["id"] == score_id), None)
        if not found:
            return None
        r = self._get(f"{API}/{score_id}", {"alt": "media", "supportsAllDrives": "true"}, stream=True)
        if r.status_code == 404:
            r.close()
            return None
        self._check(r)
        r.raw.decode_content = True
        return r.raw, found["edition"], found["size"]

    def check(self, folder):
        """How many scores are in a folder. Raises LibraryError if the server can't see it."""
        return len(self._read(folder)[0])

    def can(self, group):
        return {"add": False, "sort": self._look(group)["edits"]}

    def _list(self, group):
        return self._look(group)["scores"]

    #{"scores", "folders": {its path: its id}, "edits": whether it was shared as an Editor}
    def _look(self, group):
        folder, version = group["folder"], group.get("version")
        if not folder:
            raise LibraryError("This group has no folder of scores yet.")
        with self._lock:
            lock = self._locks.setdefault(folder, threading.Lock())
        with lock:  # one look at a time, and the others wait for its answer
            had, at, its_version = self._lists.get(folder, (None, 0, None))
            if had and time.monotonic() - at < LOOK_AGAIN_AFTER and its_version == version:
                return had
            try:
                scores, folders, edits = self._read(folder)
            except LibraryError:
                if had and time.monotonic() - at < GOOD_FOR:
                    return had
                raise
            made = {"scores": scores, "folders": folders, "edits": edits}
            self._lists[folder] = (made, time.monotonic(), version)
            return made

    # ---- sorting ----

    def move(self, group, ids, folder):
        self._move(group, [i for i in ids if any(s["id"] == i for s in self._list(group))], self._folder(group, folder))

    def remove(self, group, ids):
        self.move(group, ids, REMOVED)

    def removed(self, group):
        place = self._child(group["folder"], REMOVED)
        return in_order({"id": f["id"], "title": os.path.splitext(f["name"])[0], "folder": ""}
                        for f in self._children([place]) if f["mimeType"] != FOLDER) if place else []

    def restore(self, group, ids):
        self._move(group, [s["id"] for s in self.removed(group) if s["id"] in ids], group["folder"])

    def rename(self, group, score_id, title):
        if any(s["id"] == score_id for s in self._list(group)):
            self._change("PATCH", f"{API}/{score_id}", {}, {"name": f"{title}.pdf"})

    def _move(self, group, ids, to):
        for score_id in ids:
            r = self._get(f"{API}/{score_id}", {"fields": "parents", "supportsAllDrives": "true"})
            self._check(r)
            had = r.json().get("parents", [])
            if to not in had:
                self._change("PATCH", f"{API}/{score_id}", {"addParents": to, "removeParents": ",".join(had)}, {})

    #the id of a folder within the group's, made if it isn't there
    def _folder(self, group, path):
        known, at = self._look(group)["folders"], group["folder"]
        if path in known:
            return known[path]
        for name in path.split("/"):
            at = self._child(at, name) or self._change("POST", API, {"fields": "id"}, {"name": name, "mimeType": FOLDER, "parents": [at]})["id"]
        return at

    def _child(self, parent, name):
        return next((f["id"] for f in self._children([parent]) if f["mimeType"] == FOLDER and f["name"] == name), None)

    def _change(self, method, url, params, body):
        r = self._ask(method, url, params={**params, "supportsAllDrives": "true"}, json=body)
        if r.status_code == 403:
            print(f"Google Drive refused a change: {r.text[:300]}", flush=True)
            r.close()
            raise LibraryError("Google Drive didn't allow that change. The folder has to be shared with the app as an Editor, "
                               "and some files can only be moved by their owner.")
        self._check(r)
        return r.json()

    def try_out(self, group):
        """Sort one score and put it back, to see whether Google allows it. Returns [{"what", "ok", "why"}]."""
        done, put_back = [], None

        def step(what, do):
            try:
                made, why = do(), ""
            except LibraryError as error:
                made, why = None, str(error)
            done.append({"what": what, "ok": not why, "why": why})
            return made
        look = self._look(group)
        step(f"Read the folder: {len(look['scores'])} scores", lambda: None)
        if not look["edits"]:
            done.append({"what": "May change the folder", "ok": False, "why": "The folder is shared with the app as a Viewer. Make it an Editor."})
            return done
        place = step("Make a folder in it", lambda: self._change("POST", API, {"fields": "id"}, {
            "name": "_Score Viewer test", "mimeType": FOLDER, "parents": [group["folder"]]})["id"])
        if place and look["scores"]:
            one = look["scores"][0]
            r = self._get(f"{API}/{one['id']}", {"fields": "parents", "supportsAllDrives": "true"})
            put_back = r.json().get("parents", []) if r.status_code == 200 else []
            if put_back:
                step(f"Move “{one['title']}” into it", lambda: self._move(group, [one["id"]], place))
                step("Put it back", lambda: self._move(group, [one["id"]], put_back[0]))
        if place:
            step("Take the folder away", lambda: self._change("PATCH", f"{API}/{place}", {}, {"trashed": True}))
        return done

    #the whole folder, or an error: never part of it (see library.py)
    def _read(self, root):
        r = self._get(f"{API}/{root}", {"fields": "id,mimeType,trashed,capabilities(canAddChildren)", "supportsAllDrives": "true"})
        if r.status_code == 404:
            raise LibraryError("The group's Google Drive folder can't be opened. Its leader may have stopped sharing it with this app.")
        self._check(r)
        if r.json().get("mimeType") != FOLDER or r.json().get("trashed"):
            raise LibraryError("The group's Google Drive folder has been deleted, or isn't a folder.")
        edits = bool(r.json().get("capabilities", {}).get("canAddChildren"))
        scores, paths, seen, waiting = [], {"": root}, {root}, [(root, "")]
        while waiting:
            now, waiting = dict(waiting[:AT_ONCE]), waiting[AT_ONCE:]
            for f in self._children(list(now)):
                # a file can be in several folders, in old Drives
                path = next((now[p] for p in f.get("parents", []) if p in now), None)
                if path is None or f["name"].startswith((".", "_")):
                    continue
                if f["mimeType"] == FOLDER:
                    if f["id"] not in seen:
                        seen.add(f["id"])
                        its_path = f"{path}/{f['name']}".lstrip("/")
                        paths.setdefault(its_path, f["id"])
                        waiting.append((f["id"], its_path))
                elif f["mimeType"] == PDF or f["name"].lower().endswith(".pdf"):
                    edition = f.get("md5Checksum") or hashlib.md5(f["modifiedTime"].encode()).hexdigest()
                    scores.append({"id": f["id"], "title": os.path.splitext(f["name"])[0] if f["name"].lower().endswith(".pdf") else f["name"],
                                   "folder": path, "part": None, "edition": edition[:24], "size": int(f.get("size", 0))})
            if len(seen) > MAX_FOLDERS or len(scores) > MAX_SCORES:
                raise LibraryError(f"The group's folder is too big for this app: more than {MAX_FOLDERS} folders or {MAX_SCORES} scores.")
        return in_order({s["id"]: s for s in scores}.values()), paths, edits

    def _children(self, folders):
        params = {"q": "(" + " or ".join(f"'{i}' in parents" for i in folders) + ") and trashed = false", "pageSize": 1000,
                  "fields": "nextPageToken,incompleteSearch,files(id,name,mimeType,parents,md5Checksum,size,modifiedTime)",
                  "supportsAllDrives": "true", "includeItemsFromAllDrives": "true"}
        while True:
            r = self._get(API, params)
            self._check(r)
            body = r.json()
            if body.get("incompleteSearch"):
                raise LibraryError("Google Drive gave only part of the group's folder. It will be read again shortly.")
            yield from body.get("files", [])
            if not body.get("nextPageToken"):
                return
            params = {**params, "pageToken": body["nextPageToken"]}

    def _get(self, url, params, stream=False):
        return self._ask("GET", url, params=params, stream=stream)

    def _ask(self, method, url, **options):
        import requests
        from google.auth.exceptions import GoogleAuthError
        try:
            if self._session is None:
                self._session = google_session()
            return self._session.request(method, url, timeout=TIMEOUT, **options)
        except (requests.RequestException, GoogleAuthError, OSError) as error:
            raise LibraryError("Google Drive can't be reached just now.") from error

    @staticmethod
    def _check(r):
        if r.status_code != 200:
            print(f"Google Drive answered {r.status_code}: {r.text[:300]}", flush=True)
            r.close()
            raise LibraryError("Google Drive can't be read just now.")
