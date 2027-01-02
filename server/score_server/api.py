"""The group's API, as a Flask blueprint so that another app can take it in.

It is given these, and knows nothing else about its surroundings:

    store           keeps members, marks and setlists (store.py)
    library         the group's scores (library.py)
    who()           the member making this request, {"id", "group_id", "name", "role"}, or None
    linked(member)  optional: setlists made somewhere else, such as the concerts in Band PDF Manager, as this member
                    should see them: [{"id", "name", "source", "items": [{"id", "score", "note"}]}]. A piece that
                    has no part for this member has score None and says so in its note
"""
import hashlib
import json
import math
import re
from functools import wraps

from flask import Blueprint, Response, g, jsonify, request

from .library import LibraryError
from .own import PIECE, PIECES
from .rules import LEADER

MAX_BATCH = 500
MAX_POINTS = 20000
MAX_TEXT = 500
MAX_ITEMS = 300
MAX_REV = 10**9
MAX_SORTED = 100  # scores moved in one request. In Google Drive each is a request of its own
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
COLOR = re.compile(r"#[0-9A-Fa-f]{6}")
PLACED = {"text": "text", "chord": "text", "stamp": "stamp"}  # type -> the field that says what it shows


def _error(code, description, status):
    return jsonify({"code": code, "description": description}), status


def _number(v, low, high):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and low <= v <= high


def _whole(v, low, high):
    return isinstance(v, int) and not isinstance(v, bool) and low <= v <= high


def _content(c):
    """The parts of a mark's content that we know, or None if it isn't right."""
    if not isinstance(c, dict) or not isinstance(c.get("color"), str) or not COLOR.fullmatch(c["color"]) \
            or not _number(c.get("size"), 0.0001, 1):
        return None
    made = {"type": c.get("type"), "size": c["size"], "color": c["color"]}
    if made["type"] in ("stroke", "highlight"):
        strokes = c.get("strokes")
        if not isinstance(strokes, list) or not strokes or not all(isinstance(s, list) and s for s in strokes) \
                or sum(map(len, strokes)) > MAX_POINTS:
            return None
        if not all(isinstance(p, list) and len(p) == 3 and all(_number(n, -10, 10) for n in p) for s in strokes for p in s):
            return None
        return {**made, "strokes": strokes}
    shows = PLACED.get(made["type"]) if isinstance(made["type"], str) else None
    if not shows or not isinstance(c.get(shows), str) or not 0 < len(c[shows]) <= MAX_TEXT \
            or not _number(c.get("x"), -10, 10) or not _number(c.get("y"), -10, 10):
        return None
    return {**made, "x": c["x"], "y": c["y"], shows: c[shows]}


def check_mark(m):
    """(the mark with only the fields we know, None), or (None, a reason to refuse it)."""
    if not isinstance(m, dict) or not all(isinstance(m.get(k), str) and ID.fullmatch(m[k])
                                          for k in ("id", "score", "author", "device")):
        return None, "invalid"
    # the app never sends these (toSend in marks.ts). If one ever arrives, it is not stored
    if m.get("visibility") != "shared":
        return None, "not_shared"
    if not _whole(m.get("rev"), 1, MAX_REV) or not isinstance(m.get("deleted"), bool) \
            or not _whole(m.get("page"), 0, 100000) or not isinstance(m.get("edition"), str) or len(m["edition"]) > 64 \
            or not _number(m.get("created"), 0, 1e15) or m.get("origin") not in ("hand", "generated") \
            or not (m.get("bar") is None or _whole(m["bar"], 0, 100000)):
        return None, "invalid"
    content = None if m["deleted"] else _content(m.get("content"))
    if content is None and not m["deleted"]:
        return None, "invalid"
    return {**{k: m.get(k) for k in ("id", "score", "author", "device", "visibility", "rev", "deleted", "page",
                                     "edition", "created", "origin", "bar")}, "content": content}, None


def check_items(items):
    """A setlist's items with only the fields we know, or None if they aren't right."""
    if not isinstance(items, list) or len(items) > MAX_ITEMS:
        return None
    made = []
    for i in items:
        if not isinstance(i, dict) or not isinstance(i.get("id"), str) or not ID.fullmatch(i["id"]) \
                or not isinstance(i.get("note"), str) or len(i["note"]) > MAX_TEXT \
                or not (i.get("score") is None or isinstance(i["score"], str) and ID.fullmatch(i["score"])) \
                or not all(i.get(k) is None or _whole(i[k], 1, 100000) for k in ("from", "to")):
            return None
        made.append({k: i.get(k) for k in ("id", "score", "note", "from", "to")})
    return made


def check_folder(v):
    """A collection's name, or None if it can't be one. One inside another is "Jigs/Session"; "" is in none."""
    if not isinstance(v, str) or len(v) > 200 or not v.isprintable():
        return None
    names = [n.strip() for n in v.split("/") if n.strip()]
    return None if len(names) > 5 or any(n.startswith((".", "_")) for n in names) else "/".join(names)


def check_title(v):
    return v.strip() if isinstance(v, str) and 0 < len(v.strip()) <= 200 and v.isprintable() and "/" not in v else None


def group_blueprint(store, library, who, linked=None):
    bp = Blueprint("group", __name__)

    def member_only(f):
        @wraps(f)
        def decorated(*args, **kwargs):
            g.member = who()
            if g.member is None:
                return _error("not_a_member", "This device isn't in the group any more. Join again with the group's code.", 401)
            return f(*args, **kwargs)
        return decorated

    def body():
        sent = request.get_json(silent=True)
        return sent if isinstance(sent, dict) else {}

    #what this member may do with the group's scores
    def may(group):
        can, leads = library.can(group), g.member["role"] == LEADER
        return {"add": can["add"] and (leads or bool(group.get("members_add"))), "sort": can["sort"] and leads}

    #runs an endpoint that changes scores, if this member may, with the group. Everyone hears of it at their next sync
    def changes_scores(need):
        def decorate(f):
            @wraps(f)
            @member_only
            def decorated(*args, **kwargs):
                group = store.get_group(g.member["group_id"])
                try:
                    if not may(group)[need]:
                        return _error("not_allowed", "Only the group's leader can do that.", 403)
                    try:
                        return f(group, *args, **kwargs)
                    finally:
                        store.update_group(group["id"])  # even if it failed half way
                except LibraryError as error:
                    return _error("no_library", str(error), 503)
            return decorated
        return decorate

    def some_ids():
        ids = body().get("ids")
        return ids if isinstance(ids, list) and 0 < len(ids) <= MAX_SORTED and all(isinstance(i, str) and ID.fullmatch(i) for i in ids) else None

    #what anyone may ask: whether a group server is here, and how people prove who they are
    @bp.get("/hello")
    def hello():
        return jsonify({"login": "code"})

    def linked_lists():
        return [{**{k: s[k] for k in ("id", "name", "source")}, "items": [{"from": None, "to": None, **i} for i in s["items"]]}
                for s in (linked(g.member) if linked else [])]

    #everything a device needs to keep up, in one request, because every device asks every few seconds.
    #    marks   the changes to marks after the number `marks`, oldest first. `next` is the number to give next time,
    #            and `more` means to ask again at once
    #    rest    the group, its scores and its setlists, or null if nothing in them has changed since `tag`. `scores` in
    #            it is null, with a `problem`, when the list can't be had just now: the device keeps what it has
    @bp.get("/sync")
    @member_only
    def sync():
        group = store.get_group(g.member["group_id"])
        since = request.args.get("marks", 0, type=int)
        # a number from the future means the server's data was restored from a backup: begin again
        since = since if 0 <= since <= group["seq"] else 0
        marks, seq, more = ([], since, False) if since == group["seq"] else store.marks_since(group["id"], since)
        try:
            scores, can, problem = library.scores(group), may(group), None
        except LibraryError as error:
            scores, can, problem = None, {"add": False, "sort": False}, str(error)
        lists = linked_lists()
        known = json.dumps([group["id"], group["version"], g.member["role"], scores, can, problem, lists], sort_keys=True)
        tag, rest = hashlib.sha256(known.encode()).hexdigest()[:24], None
        if tag != request.args.get("tag"):
            rest = {"group": {"id": group["id"], "name": group["name"], "plan": group["plan"], "me": g.member["id"],
                              "role": g.member["role"], "members": store.members(group["id"]), "can": can,
                              "members_add": bool(group.get("members_add")),
                              **({"join_code": group["join_code"]} if g.member["role"] == LEADER else {})},
                    "scores": scores, "problem": problem, "setlists": store.setlists(group["id"]), "linked": lists}
        return jsonify({"marks": marks, "next": seq, "more": more, "tag": tag, "rest": rest})

    @bp.get("/scores/<string:score_id>/file")
    @member_only
    def score_file(score_id):
        try:
            opened = library.open(store.get_group(g.member["group_id"]), score_id)
        except LibraryError as error:
            return _error("no_library", str(error), 503)
        if opened is None:
            return _error("no_score", "This score isn't in the group's folder any more.", 404)
        f, edition, size = opened
        # sent piece by piece and without a Content-Length, because Cloud Run refuses a whole answer over 32 MB. The
        # app checks what arrived against X-Size
        response = Response(iter(lambda: f.read(256 * 1024), b""), mimetype="application/pdf",
                            headers={"X-Edition": edition, "X-Size": str(size), "Cache-Control": "no-store"})
        response.call_on_close(f.close)
        return response

    #one piece of a PDF that is being added. `upload` is an id the app makes up, and pieces are numbered from 0
    @bp.put("/uploads/<string:upload>/<int:n>")
    @member_only
    def put_piece(upload, n):
        group, data = store.get_group(g.member["group_id"]), request.get_data()
        if not ID.fullmatch(upload) or not 0 <= n < PIECES or not 0 < len(data) <= PIECE:
            return _error("bad_piece", "This score is too big to add. The most is 200 MB.", 400)
        if n == 0 and b"%PDF-" not in data[:1024]:
            return _error("not_a_pdf", "This file isn't a PDF.", 400)
        try:
            if not may(group)["add"]:
                return _error("not_allowed", "Only the group's leader can add scores.", 403)
            library.keep_piece(group, g.member["id"], upload, n, data)
        except LibraryError as error:
            return _error("no_library", str(error), 503)
        return "", 204

    #body: {upload, pieces, size, title, folder}, and `replace` to make it a new version of that score, which keeps its
    #marks, name and place. Answers {id, edition}
    @bp.post("/scores")
    @changes_scores("add")
    def add_score(group):
        b = body()
        title, folder, replace = check_title(b.get("title")), check_folder(b.get("folder")), b.get("replace")
        if not isinstance(b.get("upload"), str) or not ID.fullmatch(b["upload"]) or not _whole(b.get("pieces"), 1, PIECES) \
                or not _whole(b.get("size"), 1, PIECE * PIECES) or not title or folder is None \
                or not (replace is None or isinstance(replace, str) and ID.fullmatch(replace)):
            return _error("bad_score", "A score needs a name of up to 200 letters, with no slash in it.", 400)
        if replace and g.member["role"] != LEADER:
            return _error("not_allowed", "Only the group's leader can replace a score.", 403)
        return jsonify(library.add(group, g.member["id"], b["upload"], b["pieces"], b["size"], title, folder, replace))

    #body: {ids, folder}
    @bp.post("/scores/move")
    @changes_scores("sort")
    def move_scores(group):
        ids, folder = some_ids(), check_folder(body().get("folder"))
        if not ids or folder is None:
            return _error("bad_folder", "A collection's name can't begin with a dot or an underscore.", 400)
        library.move(group, ids, folder)
        return "", 204

    #body: {title}
    @bp.post("/scores/<string:score_id>/title")
    @changes_scores("sort")
    def rename_score(group, score_id):
        title = check_title(body().get("title"))
        if not title:
            return _error("bad_score", "A score needs a name of up to 200 letters, with no slash in it.", 400)
        library.rename(group, score_id, title)
        return "", 204

    #body: {ids}. Nothing is deleted, and the marks stay with them
    @bp.post("/scores/<any(remove, restore):what>")
    @changes_scores("sort")
    def remove_or_restore(group, what):
        ids = some_ids()
        if not ids:
            return _error("bad_request", "Choose some scores first.", 400)
        getattr(library, what)(group, ids)
        return "", 204

    @bp.get("/scores/removed")
    @member_only
    def removed_scores():
        group = store.get_group(g.member["group_id"])
        try:
            return jsonify({"scores": library.removed(group) if may(group)["sort"] else []})
        except LibraryError as error:
            return _error("no_library", str(error), 503)

    #body: {members_add}: whether everyone may add scores, or only the leader
    @bp.post("/group")
    @member_only
    def change_group():
        if g.member["role"] != LEADER or not isinstance(body().get("members_add"), bool):
            return _error("not_allowed", "Only the group's leader can do that.", 403)
        store.update_group(g.member["group_id"], members_add=body()["members_add"])
        return "", 204

    #body: {marks: [...]}. Answers {refused: {id: reason}}; every mark not named there is stored
    @bp.post("/marks")
    @member_only
    def post_marks():
        marks = (request.get_json(silent=True) or {}).get("marks")
        if not isinstance(marks, list) or len(marks) > MAX_BATCH:
            return _error("bad_request", f"Send a list of up to {MAX_BATCH} marks.", 400)
        refused, good = {}, []
        for sent in marks:
            mark, reason = check_mark(sent)
            if mark:
                good.append(mark)
            else:
                refused[str(sent.get("id") if isinstance(sent, dict) else sent)[:64]] = reason
        refused.update(store.put_marks(g.member, good) if good else {})
        return jsonify({"refused": refused})

    #body: {base, name, items}. 409 with the setlist as it is now (or null) if someone else changed or deleted it
    @bp.put("/setlists/<string:setlist_id>")
    @member_only
    def put_setlist(setlist_id):
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        name, items = body.get("name"), check_items(body.get("items"))
        if not ID.fullmatch(setlist_id) or not isinstance(name, str) or not 0 < len(name.strip()) <= 80 \
                or items is None or not _whole(body.get("base"), 0, MAX_REV):
            return _error("bad_setlist", "This setlist couldn't be read.", 400)
        now, taken = store.put_setlist(g.member, setlist_id, body["base"], name.strip(), items)
        return jsonify({"setlist": now}), 200 if taken else 409

    @bp.delete("/setlists/<string:setlist_id>")
    @member_only
    def delete_setlist(setlist_id):
        if not store.delete_setlist(g.member, setlist_id):
            return _error("not_yours", "Only the person who made this setlist, or the leader, can delete it.", 403)
        return jsonify({})

    return bp
