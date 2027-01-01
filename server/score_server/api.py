"""The group's API, as a Flask blueprint so that another app can take it in.

It is given these, and knows nothing else about its surroundings:

    store           keeps members, marks and setlists (store.py)
    library         the group's scores (library.py)
    who()           the member making this request, {"id", "group_id", "name", "role"}, or None
    linked(member)  optional: setlists made somewhere else, such as the concerts in Band PDF Manager, as this member
                    should see them: [{"id", "name", "source", "items": [{"id", "score", "note"}]}]. A piece that
                    has no part for this member has score None and says so in its note
"""
import math
import re
from functools import wraps

from flask import Blueprint, g, jsonify, request, send_file

MAX_BATCH = 500
MAX_POINTS = 20000
MAX_TEXT = 500
MAX_ITEMS = 300
MAX_REV = 10**9
ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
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

    #what anyone may ask: whether a group server is here, and how people prove who they are
    @bp.get("/hello")
    def hello():
        return jsonify({"login": "code"})

    @bp.get("/group")
    @member_only
    def group():
        found = store.get_group(g.member["group_id"])
        answer = {"id": found["id"], "name": found["name"], "plan": found["plan"], "me": g.member["id"],
                  "role": g.member["role"], "members": store.members(found["id"])}
        if g.member["role"] == "leader":
            answer["join_code"] = found["join_code"]
        return jsonify(answer)

    @bp.get("/scores")
    @member_only
    def scores():
        return jsonify({"scores": library.scores(g.member["group_id"])})

    @bp.get("/scores/<string:score_id>/file")
    @member_only
    def score_file(score_id):
        opened = library.open(g.member["group_id"], score_id)
        if opened is None:
            return _error("no_score", "This score isn't in the group's folder any more.", 404)
        f, edition = opened
        response = send_file(f, mimetype="application/pdf", etag=edition, conditional=True, max_age=0)
        response.headers["X-Edition"] = edition
        return response

    #every change after `since`, oldest first. `next` is what to pass as `since` next time; `more` means ask at once
    @bp.get("/marks")
    @member_only
    def get_marks():
        since = request.args.get("since", 0, type=int)
        marks, seq, more = store.marks_since(g.member["group_id"], since)
        return jsonify({"marks": marks, "next": seq, "more": more})

    #body: {marks: [...]}. Answers {refused: {id: reason}}; every mark not named there is stored
    @bp.post("/marks")
    @member_only
    def post_marks():
        marks = (request.get_json(silent=True) or {}).get("marks")
        if not isinstance(marks, list) or len(marks) > MAX_BATCH:
            return _error("bad_request", f"Send a list of up to {MAX_BATCH} marks.", 400)
        refused = {}
        for sent in marks:
            mark, reason = check_mark(sent)
            reason = reason or store.put_mark(g.member, mark)
            if reason:
                refused[str(sent.get("id") if isinstance(sent, dict) else sent)[:64]] = reason
        return jsonify({"refused": refused})

    @bp.get("/setlists")
    @member_only
    def get_setlists():
        made = [{**{k: s[k] for k in ("id", "name", "source")}, "items": [{"from": None, "to": None, **i} for i in s["items"]]}
                for s in (linked(g.member) if linked else [])]
        return jsonify({"setlists": store.setlists(g.member["group_id"]), "linked": made})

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
