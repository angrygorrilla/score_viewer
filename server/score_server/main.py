"""Run a group on this computer:  python -m score_server --scores "D:\\Music\\Celtic Music" --name "Our band"

Serves the app and the group's API on one address. Everyone on the same network can open it and join with the code.
hosted.py is the same thing for Google Cloud.
"""
import argparse
import io
import os
import socket
import time
from collections import defaultdict, deque

from flask import Flask, abort, jsonify, request, send_file, send_from_directory

from .api import group_blueprint
from .library import FolderLibrary

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.environ.get("READER_APP") or os.path.normpath(os.path.join(HERE, "..", "..", "app", "dist"))
JOIN_TRIES, JOIN_WINDOW = 10, 60  # wrong codes allowed from one address in this many seconds
JOIN_TRIES_IN_ALL = 200  # and from everywhere together
HEADERS = {
    # only this site's own code runs in the app. WebAssembly is pdf.js's decoders for scans
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
                               "img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; "
                               "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}


#label: what to add to the app's name, such as "dev", so that a copy for trying things out isn't taken for the real one
def create_app(store, library, app_folder=APP, linked=None, label=None):
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024
    wrong = defaultdict(deque)

    def who():
        kind, _, token = request.headers.get("Authorization", "").partition(" ")
        return store.member_with_token(token) if kind == "Bearer" and token else None

    app.register_blueprint(group_blueprint(store, library, who, linked), url_prefix="/api")

    #forgets old tries as it goes, addresses and all
    def too_many(address):
        for key in [k for k, tries in wrong.items() if time.monotonic() - tries[-1] > JOIN_WINDOW]:
            del wrong[key]
        recent = {k: sum(time.monotonic() - t <= JOIN_WINDOW for t in tries) for k, tries in wrong.items()}
        return recent.get(address, 0) >= JOIN_TRIES or sum(recent.values()) >= JOIN_TRIES_IN_ALL

    #body: {code, name}. The group's code makes a member; the leader's code makes a leader
    @app.post("/api/join")
    def join():
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        code, name = body.get("code"), body.get("name")
        if not isinstance(code, str) or not isinstance(name, str) or not 0 < len(name.strip()) <= 40:
            return jsonify({"code": "bad_request", "description": "Enter the group's code and your name."}), 400
        if too_many(request.remote_addr):
            return jsonify({"code": "slow_down", "description": "Too many wrong codes. Wait a minute, then try again."}), 429
        joined = store.join(code.strip().upper(), name.strip()) if 0 < len(code.strip()) <= 64 else None
        if joined is None:
            wrong[request.remote_addr].append(time.monotonic())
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
        kind = {"index.html": "text/html", "manifest.webmanifest": "application/manifest+json"}.get(path)
        if label and kind:
            with open(os.path.join(app_folder, path), encoding="utf-8") as f:
                text = f.read().replace("Score Viewer", f"Score Viewer ({label})").replace('"short_name": "Scores"', f'"short_name": "Scores ({label})"')
            response = send_file(io.BytesIO(text.encode()), mimetype=kind)
        else:
            response = send_from_directory(app_folder, path)
        # files in assets/ have their content's hash in their name; the rest must be checked each time
        response.headers["Cache-Control"] = "max-age=31536000, immutable" if path.startswith("assets/") else "no-cache"
        return response

    @app.after_request
    def secure(response):
        for name, value in HEADERS.items():
            response.headers.setdefault(name, value)
        if request.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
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
    from .store import Store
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
    group = next(iter(store.groups()), None) or store.create_group(args.name)
    library = FolderLibrary(store, args.scores)
    address = "127.0.0.1" if args.only_here else local_address()
    print(f"\n{group['name']}: {len(library.scores(group))} scores\n"
          f"  Open         http://{address}:{args.port}\n"
          f"  Group code   {group['join_code']}   for everyone\n"
          f"  Leader code  {group['leader_code']}   for whoever runs the group\n", flush=True)
    from waitress import serve
    try:
        serve(create_app(store, library), host="127.0.0.1" if args.only_here else "0.0.0.0", port=args.port, threads=8)
    except OSError as error:
        raise SystemExit(f"Port {args.port} can't be used ({error.strerror}). Is this already running? If not, choose another with --port.")
