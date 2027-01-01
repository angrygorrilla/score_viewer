"""The group server for the whole-app tests. Any code makes a group the first time it is used, so each test has its own."""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "server"))
from waitress import serve

from score_server.library import FolderLibrary
from score_server.main import create_app
from score_server.store import Store

with tempfile.TemporaryDirectory() as folder:
    store = Store(os.path.join(folder, "db.sqlite3"))
    join = store.join

    def join_any(code, name):
        code = code.upper().removesuffix("-LEADER")
        if not store._row("SELECT id FROM groups WHERE join_code = ?", code):
            group = store.create_group("Ceilidh Band")
            store._db.execute("UPDATE groups SET join_code = ?, leader_code = ? WHERE id = ?", (code, code + "-LEADER", group["id"]))
        return None

    store.join = lambda code, name: join_any(code, name) or join(code, name)
    library = FolderLibrary(store, os.path.join(HERE, "scores"))

    #stands in for Band PDF Manager: one concert, with a piece that has no part for anyone here
    def linked(member):
        ids = {s["title"]: s["id"] for s in library.scores(store.get_group(member["group_id"]))}
        return [{"id": "c1", "name": "Spring concert", "source": "Band PDF Manager", "items": [
            {"id": "p1", "score": ids["Irish Washerwoman"], "note": ""},
            {"id": "p2", "score": None, "note": "Sleigh Ride: no part for you"},
            {"id": "p3", "score": ids["Swallowtail Jig"], "note": ""}]}]

    serve(create_app(store, library, linked=linked), host="127.0.0.1", port=int(os.environ.get("E2E_PORT", 5066)))
