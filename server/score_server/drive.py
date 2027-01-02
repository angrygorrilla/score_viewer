"""Scores from a Google Drive folder that the group's leader has shared with this server.

The server has a Google address of its own (a service account), and the leader shares one folder with it as a Viewer,
as with a person. So nobody signs in to Drive, the server can only read, and it sees nothing else of anyone's. A score
keeps its Drive id, and so its marks, when its file is renamed, moved or given a new version.
"""
import hashlib
import os
import re
import threading
import time

from .library import LibraryError, in_order

API = "https://www.googleapis.com/drive/v3/files"
SCOPE = "https://www.googleapis.com/auth/drive.readonly"
FOLDER, PDF = "application/vnd.google-apps.folder", "application/pdf"
FILE_ID = re.compile(r"[A-Za-z0-9_-]{10,200}")
LOOK_AGAIN_AFTER = 60  # seconds
GOOD_FOR = 6 * 3600  # seconds the last list is used for while Drive can't be reached
MAX_FOLDERS, MAX_SCORES = 1000, 10000
AT_ONCE = 30  # folders asked about in one request
TIMEOUT = (10, 60)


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
        return len(self._read(folder))

    def _list(self, group):
        folder = group["folder"]
        if not folder:
            raise LibraryError("This group has no folder of scores yet.")
        with self._lock:
            lock = self._locks.setdefault(folder, threading.Lock())
        with lock:  # one look at a time, and the others wait for its answer
            scores, at = self._lists.get(folder, (None, 0))
            if scores is not None and time.monotonic() - at < LOOK_AGAIN_AFTER:
                return scores
            try:
                made = self._read(folder)
            except LibraryError:
                if scores is not None and time.monotonic() - at < GOOD_FOR:
                    return scores
                raise
            self._lists[folder] = (made, time.monotonic())
            return made

    #the whole folder, or an error: never part of it (see library.py)
    def _read(self, root):
        r = self._get(f"{API}/{root}", {"fields": "id,mimeType,trashed", "supportsAllDrives": "true"})
        if r.status_code == 404:
            raise LibraryError("The group's Google Drive folder can't be opened. Its leader may have stopped sharing it with this app.")
        self._check(r)
        if r.json().get("mimeType") != FOLDER or r.json().get("trashed"):
            raise LibraryError("The group's Google Drive folder has been deleted, or isn't a folder.")
        scores, seen, waiting = [], {root}, [(root, "")]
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
                        waiting.append((f["id"], f"{path}/{f['name']}".lstrip("/")))
                elif f["mimeType"] == PDF or f["name"].lower().endswith(".pdf"):
                    edition = f.get("md5Checksum") or hashlib.md5(f["modifiedTime"].encode()).hexdigest()
                    scores.append({"id": f["id"], "title": os.path.splitext(f["name"])[0] if f["name"].lower().endswith(".pdf") else f["name"],
                                   "folder": path, "part": None, "edition": edition[:24], "size": int(f.get("size", 0))})
            if len(seen) > MAX_FOLDERS or len(scores) > MAX_SCORES:
                raise LibraryError(f"The group's folder is too big for this app: more than {MAX_FOLDERS} folders or {MAX_SCORES} scores.")
        return in_order({s["id"]: s for s in scores}.values())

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
        import requests
        from google.auth.exceptions import GoogleAuthError
        try:
            if self._session is None:
                self._session = google_session()
            return self._session.get(url, params=params, stream=stream, timeout=TIMEOUT)
        except (requests.RequestException, GoogleAuthError, OSError) as error:
            raise LibraryError("Google Drive can't be reached just now.") from error

    @staticmethod
    def _check(r):
        if r.status_code != 200:
            print(f"Google Drive answered {r.status_code}: {r.text[:300]}", flush=True)
            r.close()
            raise LibraryError("Google Drive can't be read just now.")
