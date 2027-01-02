# Architecture

The app is a web app (React) that keeps everything on the device and works offline. A small server (Flask) hands out the group's scores and passes on shared marks.

```mermaid
flowchart LR
    subgraph Device["Each player's device"]
        UI[Reader and tools] <--> DB[(All marks, scores<br/>and settings)]
    end
    DB -->|shared marks only| API
    API -->|scores, and everyone's<br/>shared marks| DB
    subgraph Server["Group server"]
        API[Group API] <--> Store[(Members and<br/>shared marks)]
        API --> Lib[Library]
    end
    Lib --> Folder[A folder of PDFs,<br/>at home]
    Lib --> Drive[A shared Google Drive<br/>folder, when hosted]
    Lib --> Own[The app's own<br/>storage, when hosted]
    Lib -.-> Manager[Band PDF Manager,<br/>later: scores and concerts]
    API -.->|linked setlists| Manager
```

## Two decisions that changed

The first draft of this plan chose Flutter, and had every device connect to Google Drive with no server. Both changed once the plan was to join [Band PDF Manager](https://github.com/angrygorrilla/Band_PDF_Manager).

| Decision | Why it changed |
| --- | --- |
| **React, not Flutter** | The manager is React and Flask. Using the same lets them share a login, hosting, components and one person's knowledge. It installs from a browser with no app store, and Capacitor can wrap it for the stores later |
| **A server, not Drive on every device** | The manager's server already holds the librarian's Drive connection. Players never have to give an app access to their Drive, and the restricted permission that needs a yearly security assessment isn't needed |

The cost of the web is pen feel: a native app can draw ink with less delay. Try it on the group's own tablets before going further. If it isn't good enough, Capacitor allows a native drawing layer on that platform alone.

## Marks

`app/src/core/marks.ts` defines the format and the rules.

- **Position:** in page widths, from the page's top left. Marks line up on every screen, zoom level and margin trim.
- **State:** `unsorted`, `private` or `shared`.
- **Version:** `rev` goes up with every change, and the higher one wins. Only the author can change a mark, so two people never compete over one.
- **Edition:** which version of the PDF it was drawn on. If the file is replaced, the app says so and asks people to check their marks.
- **Bar:** empty for now. It is there so marks can later be shared between different parts.

### Keeping private marks private

Three separate things would have to fail before a private mark leaked:

1. Everything sent goes through one function, `toSend`, which only passes shared marks. A test tries every sequence of four actions from every starting state.
2. The server refuses any mark that isn't marked shared, and doesn't store it.
3. Whole-app tests watch the traffic between two players and look for a private note in it.

Taking back a shared mark removes its contents from the server and from everyone's device at their next sync. It can't undo someone having seen it.

### Deleting

A deleted mark that was shared stays as an empty record. Otherwise a device that had been offline would bring it back. If the leader removes a mark, that is final, even if its author changes it later.

## Marks across different parts

Not built yet. To place a mark at the same bar in every part, each PDF needs a **bar map**: where each bar is on the page.

1. Find the barlines automatically where possible.
2. Show the result for correction: tap to add or remove a barline, and set the first bar's number.
3. Keep the corrected map on the server, so one person does this once per file.

Cuts, repeats, solos and tempo changes could then be shared by bar. Freehand drawings stay with their own file, because the notes around them differ.

## Setlists

`app/src/core/setlists.ts` defines one form for all three kinds, so the same screens show and play them. Yours never leave the device, the group's are stored on the server, and linked ones come from a function the server is given: `linked(member)`.

Marks have one author each, but a group setlist is everyone's, so changes can collide. Each change says which version it was made from. If the group has moved on since, the server refuses it, and the app keeps that person's version as a separate list.

While a set is playing, the songs either side are kept open and the next one's first pages are already drawn.

## Syncing

The app sends changes about a second after they are made, and asks for other people's every 10 seconds. The server numbers each change, so a device asks only for what is new since its last number. That is one small request: the scores, members and setlists are sent again only when something in them has changed.

If the server can't read its scores, it says so instead of sending a short list. Otherwise a fault in Google Drive would look like deleted files, and every tablet would delete its copies. Anything that can't be sent waits on the device.

If that isn't quick enough, the server can push changes instead. The marks and rules stay the same.

## The server

| Part | Job | To be replaced when joining the manager |
| --- | --- | --- |
| `api.py` | The group's API, as a Flask blueprint. Checks every mark it is given | No |
| `who()` | Says which member is asking. Now: a code to join, then a secret kept on the device | Yes, by the manager's Google login |
| `library.py`, `drive.py`, `own.py` | List, open, add and sort scores: in a folder on this computer, a shared Google Drive folder, or [the app's own storage](09-drive-and-collections.md) | Yes, by the manager's Drive files |
| `store.py`, `firestore_store.py` | Members, marks and setlists, in SQLite at home or Firestore when hosted | No |
| `rules.py` | What a store accepts. Both use it, and both pass the same tests | No |
| `main.py`, `hosted.py` | Start it at home, or on [Cloud Run](07-hosting.md) | Yes, by the manager's own server |

A score keeps its marks when its file is renamed, moved or replaced by a new edition.

## PDFs

[pdf.js](https://mozilla.github.io/pdf.js/) draws each page once, and marks are drawn over it. The pages either side are drawn ahead, so a turn only has to swap them. In a 150-page scanned binder (48 MB), on the computer used for testing, a turn took under 10 ms when the next pages were ready, and up to about 350 ms when turning faster than they could be drawn. Tablets will be slower, and haven't been measured.

## Known limits

- Someone with a tablet and a phone counts as two members. Private marks don't move between their devices, and shared ones can only be changed on the device that made them. The manager's login fixes this.
- At home the server has no https, so some features need [hosting](07-hosting.md).
- Codes don't expire. When hosted, they can be replaced. Nobody can be removed from a group yet.
