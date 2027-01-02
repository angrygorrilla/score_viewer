"""The group server for the whole-app tests: a fresh group each run, with codes the tests know."""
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
    group = store.create_group("Ceilidh Band")
    store._db.execute("UPDATE groups SET join_code = 'PLAYERS1', leader_code = 'LEADERLEADER'")
    serve(create_app(store, FolderLibrary(store, os.path.join(HERE, "scores"))), host="127.0.0.1", port=5066)
