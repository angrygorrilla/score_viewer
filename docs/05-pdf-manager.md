# Joining Band PDF Manager

[Band PDF Manager](https://github.com/angrygorrilla/Band_PDF_Manager) splits scores into parts and shares them with players. This app is where those players read and mark them. Together: a librarian uploads a score, and each player opens the app to find their own part for the next concert.

This is based on the manager's code at commit `be1357d` (30 December 2026). Nothing in the manager has been changed yet.

## How the pieces match

| Here | In the manager |
| --- | --- |
| Group | A librarian's band: their sections and concerts |
| Leader | The librarian |
| Member | Someone whose email is in one of the librarian's sections |
| Score | A part in a concert, copied to the section's folder in Drive |
| Folder in the score list | The concert |
| Setlist, once built | The concert's scores, in order |
| Group code | Not needed: people log in with Google |

## What to build

The group API is a Flask blueprint for this reason. It is tested with the manager's own version of Flask, and needs three things from the manager:

```python
app.register_blueprint(group_blueprint(store, library, who), url_prefix="/reader")
```

1. **`who()`**: uses the manager's login check, then finds the sections with that email address. Players aren't on the manager's invited list today, so it needs a **player** role that can only use the reader.
2. **`library`**: lists the concert files the member's section or chair was given, and opens one with the librarian's Drive connection (`drive_client.download`). Use the Drive id of the original, not of the concert's copy: an update can replace the copy, and the marks should stay.
3. **`store`**: the `marks_since` and `put_mark` calls in Firestore. `put_mark` needs a transaction, and a batch of marks should share one, because Firestore slows down when one document (the group's counter) changes many times a second.

In the app, the join screen gives way to the manager's Google login. The server already says which to show, at `/api/hello`.

**Google permissions:** none to add. The manager uses `drive.file`, and the concert copies are files it made. Players grant nothing.

**Order of work**

1. Player role and login
2. Drive library, for one real concert
3. Firestore store, tested with the same tests as SQLite, as the manager does for its own
4. An **Open in reader** link beside each concert

## Different parts

With the manager, most players have different parts. Today a mark on Trumpet 2 reaches everyone else on Trumpet 2, and nobody on tuba. Cuts, repeats and tempo changes need to reach everyone, so [sharing by bar](04-roadmap.md#next-in-order) becomes important at this point.

## Towards a paid product

Some things are expensive to add later, so they are in from the start:

- Every stored row belongs to a group, and every request is limited to the member's own. A test checks that groups can't see each other.
- The server enforces who may do what. It doesn't trust the app.
- Groups have a `plan` field. Nothing uses it yet.

Before charging anyone:

| Needed | Why |
| --- | --- |
| Google login for everyone | Codes are fine between friends, but not for strangers' accounts |
| Hosting with https, and backups with a tested restore | People will rely on it on stage |
| Delete and export a member's or a group's data | Privacy laws commonly require it. Check the ones where your customers are |
| Terms on uploaded music | Groups must hold the rights to share the copies they upload |
| Billing, and what each plan includes | A likely line: groups up to a size free, larger ones paid |
| App store versions | Optional. Both stores have rules on subscriptions sold inside an app, so check them before choosing where people pay |
| A licence for this repository | It is public with none, so others may read it but have no right to use it. Decide before outside contributions, or make it private |

If people pay, [Newzik](https://newzik.com/en/ensemble) is the product to compare with. It already has shared and private marks for ensembles. What this would offer instead: splitting and handing out parts, full Android and laptop use, and sorting marks after playing.
