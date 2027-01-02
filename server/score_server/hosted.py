"""The group server on Google Cloud Run:  python -m score_server.hosted

The same app and API as main.py, for any number of groups, with members, marks and setlists in Firestore. Each group's
scores are in a Google Drive folder, or in this app's own bucket. deploy/deploy.py puts it there. Its settings are
environment variables:

    READER_PROJECT, READER_DATABASE   where the Firestore database is
    READER_ADMIN_KEY                  what deploy.py shows to prove that it may make groups
    READER_BUCKET                     the Cloud Storage bucket for scores the app keeps itself
    READER_ACCOUNT                    this server's Google address, which folders are shared with
    READER_LABEL                      "dev" for the app that changes are tried on. Empty for the real one
    PORT                              set by Cloud Run
"""
import hmac
import os
import signal
import sys
import time

from flask import Blueprint, jsonify, request
from werkzeug.middleware.proxy_fix import ProxyFix

from .drive import DriveLibrary, folder_id
from .files import Bucket
from .library import LibraryError
from .main import create_app
from .own import OwnLibrary
from .rules import new_code

COPY_FOR = 60  # seconds


class EitherLibrary:
    """Each group's own choice: its Google Drive folder if it has one, and otherwise what the app keeps."""
    def __init__(self, drive, own):
        self.drive, self.own = drive, own

    def of(self, group):
        if group["folder"]:
            return self.drive
        if not self.own:
            raise LibraryError("This app has nowhere to keep scores yet. Run: python3 deploy/deploy.py setup")
        return self.own


#what library.py and own.py say a library has, passed on to the group's own
for _name in ("scores", "open", "can", "keep_piece", "add", "move", "rename", "remove", "restore", "removed"):
    setattr(EitherLibrary, _name, lambda self, group, *args, _name=_name: getattr(self.of(group), _name)(group, *args))


def admin_blueprint(store, library, key, account):
    """For deploy.py, which makes groups: people can't make their own yet."""
    bp = Blueprint("admin", __name__)
    SHOWN = ("id", "name", "folder", "join_code", "leader_code")

    def error(code, description, status):
        return jsonify({"code": code, "description": description}), status

    @bp.before_request
    def only_admin():
        given = request.headers.get("X-Admin-Key", "")
        if not key or not hmac.compare_digest(given.encode(), key.encode()):
            return error("forbidden", "The admin key is wrong.", 403)

    #(the folder's id, how many scores it has), or an error to send
    def look(body):
        folder = folder_id(body["folder"]) if isinstance(body.get("folder"), str) else None
        if not folder:
            return None, error("bad_folder", "That isn't the link to a Google Drive folder.", 400)
        try:
            return (folder, library.drive.check(folder)), None
        except LibraryError as problem:
            return None, error("no_folder", f"{problem} Share the folder with {account} as an Editor, then try again.", 400)

    def show(group, **more):
        return jsonify({**{k: group[k] for k in SHOWN}, **more})

    @bp.get("/groups")
    def groups():
        return jsonify({"groups": [{k: g[k] for k in SHOWN} for g in store.groups()]})

    @bp.post("/groups")
    def add():
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        name = body.get("name")
        if not isinstance(name, str) or not 0 < len(name.strip()) <= 80:
            return error("bad_name", "Give the group a name of up to 80 letters.", 400)
        if body.get("folder") is None:
            return show(store.create_group(name.strip()), scores=0)
        found, problem = look(body)
        return problem or show(store.create_group(name.strip(), found[0]), scores=found[1])

    #whether Google lets this server sort the group's folder. It moves one score and puts it back
    @bp.post("/groups/<string:group_id>/try-drive")
    def try_drive(group_id):
        group = store.get_group(group_id)
        if group is None or not group["folder"]:
            return error("no_group", "There is no group with that ID and a Google Drive folder.", 404)
        try:
            return jsonify({"steps": library.drive.try_out(group)})
        except LibraryError as problem:
            return error("no_folder", str(problem), 400)

    #bring a group's scores from its Google Drive folder into the app's own store, and then use that. It is called until
    #none are left, because one request can't take for ever
    @bp.post("/groups/<string:group_id>/leave-drive")
    def leave_drive(group_id):
        group, began = store.get_group(group_id), time.monotonic()
        if group is None or not group["folder"]:
            return error("no_group", "There is no group with that ID and a Google Drive folder.", 404)
        try:
            left = library.of({"folder": None}).copy_in(group, library.drive, lambda: time.monotonic() - began > COPY_FOR)
        except LibraryError as problem:
            return error("no_folder", str(problem), 400)
        if not left:
            store.update_group(group_id, folder=None)
        return jsonify({"left": left})

    #body: any of {folder}, {new_codes: true}. New codes don't put out anyone who has joined already
    @bp.post("/groups/<string:group_id>")
    def change(group_id):
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        if store.get_group(group_id) is None:
            return error("no_group", "There is no such group.", 404)
        changes, more = {}, {}
        if "folder" in body:
            found, problem = look(body)
            if problem:
                return problem
            changes["folder"], more["scores"] = found
        if body.get("new_codes") is True:
            changes.update(join_code=new_code(8), leader_code=new_code(12))
        return show(store.update_group(group_id, **changes), **more)

    return bp


#own: what keeps scores for the groups that have no Google Drive folder (OwnLibrary), or None
def hosted_app(store, drive, own, key, account="this server's address", **options):
    library = EitherLibrary(drive, own)
    app = create_app(store, library, **options)
    app.register_blueprint(admin_blueprint(store, library, key, account), url_prefix="/api/admin")
    # Google adds the caller's address at the end of X-Forwarded-For; anything before it is only what the caller says
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)

    @app.after_request
    def https_only(response):
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
        return response

    return app


def main():
    from waitress import serve

    from .firestore_store import FirestoreStore
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))  # Cloud Run stops servers that nobody is using
    env = os.environ
    store = FirestoreStore(env.get("READER_PROJECT") or None, env.get("READER_DATABASE") or "(default)")
    own = OwnLibrary(store, Bucket(env["READER_BUCKET"])) if env.get("READER_BUCKET") else None
    app = hosted_app(store, DriveLibrary(), own, env.get("READER_ADMIN_KEY", ""), env.get("READER_ACCOUNT", "this server's address"),
                     label=env.get("READER_LABEL"))
    # scores are big and tablets can be slow: what waits to be sent is kept small, since all of it is in memory
    serve(app, host="0.0.0.0", port=int(env.get("PORT", 8080)), threads=16, outbuf_high_watermark=1024 * 1024, ident=None)


if __name__ == "__main__":
    main()
