"""Where the app keeps PDFs of its own, for own.py: a Cloud Storage bucket when hosted, or a folder on this computer.

Both have:   put(name, data, size)   join(names, to) -> size   open(name) -> a file open for reading, or None
             delete(names)
"""
import os
import shutil
from urllib.parse import quote

from .library import LibraryError

TIMEOUT = (10, 120)


class DiskFiles:
    def __init__(self, root):
        self.root = os.path.realpath(root)

    def _path(self, name):
        path = os.path.realpath(os.path.join(self.root, *name.split("/")))
        if os.path.commonpath([path, self.root]) != self.root:
            raise ValueError(name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        return path

    def put(self, name, data, size):
        with open(self._path(name), "wb") as f:
            shutil.copyfileobj(data, f)
            if f.tell() != size:
                raise LibraryError("The score didn't arrive whole. Try again.")

    def join(self, names, to):
        with open(self._path(to), "wb") as f:
            for name in names:
                try:
                    with open(self._path(name), "rb") as piece:
                        shutil.copyfileobj(piece, f)
                except FileNotFoundError:
                    raise LibraryError("Part of the score is missing. Add it again.") from None
            return f.tell()

    def open(self, name):
        try:
            return open(self._path(name), "rb")
        except FileNotFoundError:
            return None

    def delete(self, names):
        for name in names:
            try:
                os.remove(self._path(name))
            except FileNotFoundError:
                pass


class _Sized:
    """Data of a known length, so that it is sent with that length and not in chunks."""
    def __init__(self, data, size):
        self._data, self._size = data, size

    def __len__(self):
        return self._size

    def read(self, n=-1):
        return self._data.read(n)


class Bucket:
    """Google Cloud Storage. STORAGE_EMULATOR_HOST points it at a stand-in, for the tests."""

    def __init__(self, name):
        self.name, self._session = name, None
        self._at = os.environ.get("STORAGE_EMULATOR_HOST", "https://storage.googleapis.com").rstrip("/")

    def _ask(self, method, path, expected=(200,), **options):
        import requests
        from google.auth.exceptions import GoogleAuthError
        try:
            if self._session is None:
                if "STORAGE_EMULATOR_HOST" in os.environ:
                    self._session = requests.Session()
                else:
                    import google.auth
                    from google.auth.transport.requests import AuthorizedSession
                    self._session = AuthorizedSession(google.auth.default(scopes=["https://www.googleapis.com/auth/devstorage.read_write"])[0])
            r = self._session.request(method, self._at + path, timeout=TIMEOUT, **options)
        except (requests.RequestException, GoogleAuthError, OSError) as error:
            raise LibraryError("The app's store of scores can't be reached just now.") from error
        if r.status_code not in expected:
            print(f"Cloud Storage answered {r.status_code} to {method} {path}: {r.text[:300]}", flush=True)
            r.close()
            raise LibraryError("The app's store of scores isn't working just now.")
        return r

    def _object(self, name):
        return f"/storage/v1/b/{self.name}/o/{quote(name, safe='')}"

    def put(self, name, data, size):
        r = self._ask("POST", f"/upload/storage/v1/b/{self.name}/o", params={"uploadType": "media", "name": name},
                      data=_Sized(data, size), headers={"Content-Type": "application/pdf"})
        if int(r.json()["size"]) != size:
            raise LibraryError("The score didn't arrive whole. Try again.")

    def join(self, names, to):  # at most 32 at once, which is Google's limit
        r = self._ask("POST", self._object(to) + "/compose", (200, 400, 404),
                      json={"sourceObjects": [{"name": n} for n in names], "destination": {"contentType": "application/pdf"}})
        if r.status_code != 200:
            raise LibraryError("Part of the score is missing. Add it again.")
        return int(r.json()["size"])

    def open(self, name):
        r = self._ask("GET", self._object(name), (200, 404), params={"alt": "media"}, stream=True)
        if r.status_code == 404:
            r.close()
            return None
        r.raw.decode_content = True
        return r.raw

    def delete(self, names):
        for name in names:
            self._ask("DELETE", self._object(name), (200, 204, 404))
