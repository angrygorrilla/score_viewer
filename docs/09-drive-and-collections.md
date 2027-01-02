# Adding scores and collections, through Google Drive

**Status:** a plan. Nothing here is built except what "Today" says.

## Today

The group's Drive folder already is the list of scores, so both of these work now, done in Google Drive:

- **Add a score:** put the PDF in the folder. It appears in the app within a minute or two.
- **Sort scores into collections:** make folders inside it. Each one is a heading in the app. Moving a score between them keeps its marks, because marks follow the file and not its name or place.

What is missing:

| | Now | Wanted |
| --- | --- | --- |
| Connecting Drive | Copy a server's address and share a folder with it | Press **Connect Google Drive** |
| Adding scores | Only in Google Drive, by someone who can edit the folder | From the app, on any device |
| Collections | Only in Google Drive | Make them, and move scores, in the app |
| Finding a collection | One long list with headings | Choose one and see only that |

## How connecting will work

```mermaid
sequenceDiagram
    actor L as Leader
    participant A as Score Viewer
    participant G as Google Drive
    L->>A: Connect Google Drive
    A->>G: Google's own sign-in window
    G-->>A: May use only files this app makes
    A->>G: Makes a folder, "Score Viewer - Our band"
    A->>G: Shares that folder with the app's server
    L->>G: Drags existing scores into it
    Note over A,G: From then on the app lists, adds and sorts
```

Two kinds of access are needed, because neither can do the whole job:

| | Can | Can't |
| --- | --- | --- |
| **The server's own address**, given a folder | See everything in the folder, whoever put it there. As an Editor, also make folders and move files | Add new files: Google gives such accounts no storage |
| **The leader's connection** (`drive.file`) | Add files, which count towards the leader's storage | See files that someone put in the folder by hand |

The app makes the folder with the leader's connection, so it is also allowed to share it with the server. That is the step people do by hand today.

- **Only the leader signs in to Google.** Everyone else joins with the group code, as now.
- **It can't read the rest of the leader's Drive.** `drive.file` covers only what the app makes or is handed. Google doesn't class it as sensitive, so it needs no security assessment.
- **The sign-in screen exists.** Band PDF Manager's was published on 8 December 2026 with this permission, and both apps are in one Google project. It may show the manager's name.
- **The connection is kept as the manager keeps its own:** encrypted, with the key in Secret Manager. If Google ends it, adding stops until the leader connects again. Reading and playing carry on.
- **Folders shared by hand keep working.** To get adding and sorting, the leader connects and drags the scores across. The files are the same ones, so their marks stay.

## Adding scores

**Add scores** in the app takes one or more PDFs from the device, into the collection that is open. They show up for everyone at the next sync.

- To begin with, only the leader can add. A switch lets everyone, because what they add uses the leader's storage.
- If a score of that name is already there, the app asks: **Replace it**, which keeps its marks, or **Keep both**.
- "Open a PDF" stays, for a score that is only on this device. It gains **Give to the group**, which takes its marks along.
- Files go up in pieces of 8 MB, since Cloud Run refuses a request over 32 MB.

## Collections

**A collection is a folder in Drive.** That keeps one truth: sort in either place, and both agree.

- Choose a collection along the top of the list, or **All scores**. Scores that are in none are under **Unsorted**.
- The leader makes and renames collections, selects scores, and uses **Move to**.
- A folder inside a folder is shown as "Jigs / Session".
- **Remove from the group** moves a score to a folder named `_Removed`, which the app already leaves out. Nothing is deleted, and moving it back restores it with its marks.

A score is in one collection at a time. To have a tune in several lists, use setlists, which already allow that. Tags that are only in the app were the alternative, but they would say nothing in Drive and would have to be kept in step with it.

## Order of work

1. **Try Google's side for real, on the dev app.** The tests use a pretend Drive, so these need checking first:
   - The server, as an Editor, can move files the leader owns, and files that others own.
   - A folder the app makes can be shared with the server using only `drive.file`.
   - Replacing a file keeps its id.
2. **Choosing a collection.** Needs no new access, so it helps straight away.
3. **Sorting in the app.** The folder is shared with the server as an Editor.
4. **Connecting, then adding.**
5. **Making a group in the app**, with no Cloud Shell. It comes with the manager's login, which settles who may make one: see [the integration](05-pdf-manager.md).

**Needed from you, at step 4:** in the Google Cloud console, make one OAuth client for the two apps' addresses. Google has no command for that, so the go-live guide will show it. Everything else is added to `deploy.py setup`.

## What could go wrong

| Risk | Answer |
| --- | --- |
| A file moves in Drive while someone sorts in the app | The app moves it from where it is now, and reads the folder again afterwards |
| The leader leaves, or closes their Google account | The files are theirs, and would go with them. Use an account that belongs to the group. The app says so when connecting |
| The leader's storage is full | The app says so, and nothing half-added is listed |
| Everyone can add, and someone adds rubbish | Adding is off for members until the leader allows it, and removing can be undone |
| The server's Editor access is misused | It reaches only folders shared with it, and the app never deletes |
