"""What may be stored, whatever stores it: the SQLite store on a group's own computer, and Firestore when hosted."""
import secrets

LEADER, MEMBER = "leader", "member"


#easy to read out and type: no letters that look like digits
def new_code(length):
    return "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(length))


def new_group(name, folder=None):
    """`folder` is the Google Drive folder its scores are in (drive.py). With none, the app keeps them (own.py)."""
    return {"id": secrets.token_hex(8), "name": name, "plan": "free", "folder": folder, "members_add": False,
            "join_code": new_code(8), "leader_code": new_code(12)}


def take_mark(member, old, mark):
    """Whether a shared mark that a member sent is to be stored, given the one stored now (or None).

    Returns (what to store or None, the reason it is refused or None). Neither means that the group already has it, or
    something newer. The author's newest version wins. The leader may also take down anyone's mark, and that is final.
    """
    if old and old["removed"]:
        return None, "removed"
    mine = member["id"] == (old["author"] if old else mark["author"])
    taking_down = bool(old) and not mine and member["role"] == LEADER and mark["deleted"]
    if not mine and not taking_down:
        return None, "not_yours"
    if old and not taking_down and (mark["rev"], mark["device"]) <= (old["rev"], old["device"]):
        return None, None
    # what belongs to the mark's history is not for a later version to change
    kept = {**mark, "author": old["author"] if old else member["id"], "score": old["score"] if old else mark["score"]}
    if mark["deleted"]:
        kept["content"] = None
    return {"mark": kept, "removed": taking_down}, None


def take_setlist(now, base, name, items):
    """Whether a setlist changed from version `base` (0 for a new one) is to be stored, given (name, items) as they
    are now, or None. Any member may change any of them, so two people can change one at once, and only the first
    change to a version counts. Returns "store", "same" (sent before, when the answer got lost) or "refuse"."""
    if now and (now["name"], now["items"]) == (name, items):
        return "same"
    return "store" if (now["rev"] if now else 0) == base else "refuse"
