"""Run a group on this computer:  python -m score_server --scores "D:\\Music\\Celtic Music" --name "Our band"

Serves the app and the group's API on one address. Everyone on the same network can open it and join with the code.
"""
import argparse
import os
import socket
import time
from collections import defaultdict, deque

from flask import Flask, abort, jsonify, request, send_from_directory

from .api import group_blueprint
from .library import FolderLibrary
from .store import Store

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.normpath(os.path.join(HERE, "..", "..", "app", "dist"))
JOIN_TRIES, JOIN_WINDOW = 10, 60  # wrong codes allowed from one address in this many seconds


def create_app(store, library, app_folder=APP, linked=None):
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024
    wrong = defaultdict(deque)

    def who():
        kind, _, token = request.headers.get("Authorization", "").partition(" ")
        return store.member_with_token(token) if kind == "Bearer" and token else None

    app.register_blueprint(group_blueprint(store, library, who, linked), url_prefix="/api")

    #body: {code, name}. The group's code makes a member; the leader's code makes a leader
    @app.post("/api/join")
    def join():
        body = request.get_json(silent=True) or {}
        code, name = body.get("code"), body.get("name")
        if not isinstance(code, str) or not isinstance(name, str) or not 0 < len(name.strip()) <= 40:
            return jsonify({"code": "bad_request", "description": "Enter the group's code and your name."}), 400
        tries = wrong[request.remote_addr]
        while tries and time.monotonic() - tries[0] > JOIN_WINDOW:
            tries.popleft()
        if len(tries) >= JOIN_TRIES:
            return jsonify({"code": "slow_down", "description": "Too many wrong codes. Wait a minute, then try again."}), 429
        joined = store.join(code, name.strip())
        if joined is None:
            tries.append(time.monotonic())
            return jsonify({"code": "wrong_code", "description": "No group has that code. Check it with your leader."}), 403
        member, token = joined
        return jsonify({"token": token, "member": member["id"]})

    @app.get("/")
    @app.get("/<path:path>")
    def site(path="index.html"):
        if path.startswith("api/"):
            abort(404)
        if not os.path.isfile(os.path.join(app_folder, "index.html")):
            return "The app hasn't been built yet. Run: npm --prefix app install && npm --prefix app run build", 503
        response = send_from_directory(app_folder, path)
        # files in assets/ have their content's hash in their name. Those in pdfjs/ change only with a new pdf.js, and a
        # tablet needs them to hand if this server goes off. The rest must be checked each time
        response.headers["Cache-Control"] = ("max-age=31536000, immutable" if path.startswith("assets/") else
                                             "max-age=86400" if path.startswith("pdfjs/") else "no-cache")
        return response

    return app


#this computer's address on the local network. Nothing is sent: connecting a UDP socket only picks the route
def local_address():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def main():
    args = argparse.ArgumentParser(prog="score_server", description="Share a folder of scores, and the marks on them, with a group.")
    args.add_argument("--scores", required=True, help="the folder of PDFs (folders inside it are included)")
    args.add_argument("--name", default="Our group", help="the group's name, the first time")
    args.add_argument("--data", default=os.path.join(os.path.expanduser("~"), ".score-viewer"), help="where members and marks are kept")
    args.add_argument("--port", type=int, default=5050)
    args.add_argument("--only-here", action="store_true", help="don't let other devices connect")
    args = args.parse_args()
    if not os.path.isdir(args.scores):
        raise SystemExit(f"There is no folder at {args.scores}")
    os.makedirs(args.data, exist_ok=True)
    store = Store(os.path.join(args.data, "group.sqlite3"))
    group = store.first_group() or store.create_group(args.name)
    library = FolderLibrary(store, args.scores)
    address = "127.0.0.1" if args.only_here else local_address()
    print(f"\n{group['name']}: {len(library.scores(group['id']))} scores\n"
          f"  Open         http://{address}:{args.port}\n"
          f"  Group code   {group['join_code']}   for everyone\n"
          f"  Leader code  {group['leader_code']}   for whoever runs the group\n", flush=True)
    from waitress import serve
    try:
        serve(create_app(store, library), host="127.0.0.1" if args.only_here else "0.0.0.0", port=args.port, threads=8)
    except OSError as error:
        raise SystemExit(f"Port {args.port} can't be used ({error.strerror}). Is this already running? If not, choose another with --port.")
