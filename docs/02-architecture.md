# Architecture

The app is written in Flutter and works fully offline. A shared Google Drive folder carries scores and shared marks between players. There is no server.

```mermaid
flowchart TB
    subgraph Device["Each player's device"]
        UI[Reader and drawing tools]
        DB[(Local database<br/>all marks)]
        Cache[(Downloaded scores)]
        Sync[Sync engine]
        UI <--> DB
        UI --> Cache
        DB <--> Sync
        Sync --> Cache
    end
    subgraph Shared["Shared group folder on Google Drive"]
        PDFs[Score PDFs]
        Marks[Shared marks<br/>one set of files per device]
    end
    Own[(Player's hidden app folder<br/>private and unsorted marks)]
    Sync <-->|shared only| Marks
    PDFs --> Sync
    Sync <-->|private and unsorted| Own
    Helper[Chord helper on a laptop] -->|suggestions| DB
```

## Framework

| Option | Mobile | Laptop | Pen and PDF | Verdict |
| --- | --- | --- | --- | --- |
| **Flutter** | iOS, Android | Mac, Windows, Linux | Good PDF package; draws its own canvas, so ink looks the same everywhere | **Chosen** |
| React Native | iOS, Android | Weaker | Relies on separate native PDF and ink modules per platform | More platform-specific work |
| Kotlin Multiplatform | iOS, Android | Mac, Windows, Linux | Best Android ink; less ready-made PDF support | Good second choice |
| Web app | Browser | Browser | Simplest to distribute; weaker offline storage and pedal handling on iPad | Possible later companion |
| Separate native apps | iOS, Android | Mac only | Best ink | Two or three codebases to maintain |

Apple builds need a Mac, or a cloud build service with Mac machines such as GitHub Actions.

### Main packages

| Job | Package | Notes |
| --- | --- | --- |
| Show PDFs | [pdfrx](https://pub.dev/packages/pdfrx) | MIT licence. Android, iOS, Windows, macOS, Linux and web. Needs iOS 15 or macOS 12 and later |
| Pen input | Flutter pointer events, plus [stylet](https://pub.dev/packages/stylet) if needed | Stylet adds Pencil squeeze, barrel rotation and motion prediction. It is an early release, so keep it replaceable |
| Local database | SQLite through drift | Holds every mark, setlist and setting |
| Google Drive | googleapis with platform sign-in | Behind our own storage interface |

## Code layout

```text
app/
  lib/
    reader/      page layouts, turning, pedals, performance mode
    ink/         strokes, highlighter, eraser, stamps, chord entry
    marks/       mark model, visibility, review screen
    library/     scores, setlists, import
    sync/        merge logic, sync engine
    storage/     StorageProvider interface, Google Drive version
packages/
  score_format/  file format and merge rules, pure Dart, heavily tested
tools/
  chord_helper/  Python program for chord suggestions
docs/
```

`score_format` has no interface code, so its merge rules can be tested without a device.

## Google Drive access

This is the most constrained part of the design. Google offers these permissions:

| Permission | What it allows | Google's requirements | Fits? |
| --- | --- | --- | --- |
| `drive.file` | Only files the app created, or that this user picked | [Basic verification](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) | **No**, see below |
| `drive.readonly` | Read all of the user's Drive files | Restricted: full verification for a public app | Reading only |
| `drive` | Read and write all of the user's Drive files | Restricted: full verification for a public app | **Yes** |
| `drive.appdata` | A hidden folder for this app in the user's own Drive | Basic verification | **Yes**, for private marks |

`drive.file` looks ideal but doesn't work for a group. Access is [per user and per file](https://nango.dev/blog/fix-google-drive-api-404-file-not-found/), and picking a folder [doesn't include the files inside it](https://www.eghuro.cz/posts/google-drive-file-picker-folder-empty-list/). Every member would have to pick every score, and every other member's marks file, by hand.

**Choice:** use `drive` plus `drive.appdata`, and stay within Google's [personal-use exception](https://support.google.com/cloud/answer/13464323?hl=en), which covers fewer than 100 users known to us.

What this means in practice:

- Members see an "unverified app" warning the first time they sign in.
- Google's 100-user cap counts every user [over the life of the project](https://discuss.google.dev/t/app-name-verification-failures-on-required-publishing-but-this-is-for-my-personal-use-only/354816), not current users.
- The Google project must be set to "In production". In "Testing", sign-ins [expire after 7 days](https://discuss.google.dev/t/how-to-avoid-app-verification/123013).
- The permission technically covers a member's whole Drive. The app only opens the group folder, and the sign-in screen should say so.

**If the app is released publicly**, it needs Google's restricted verification. A [security assessment, renewed at least yearly](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification), also applies if Drive data passes through a server. At that point, moving scores and marks to our own server is probably simpler.

### Other storage

All Drive code sits behind one interface, so a different service doesn't affect the rest of the app:

```dart
abstract class StorageProvider {
  Future<List<RemoteFile>> list(String folder);
  Future<Uint8List> read(String fileId);
  Future<void> write(String path, Uint8List data);
  Stream<RemoteChange> changes();
}
```

Dropbox, OneDrive, Nextcloud or our own server can be added this way.

## Files in the group folder

```text
Our Group/                          shared with all members as editors
  Autumn Leaves.pdf                 scores, in any folders the group likes
  Concert 2027/
    Finale.pdf
  _scoreviewer/                     managed by the app
    group.json                      group name, leader, format version
    log/
      <device-id>/
        profile.json                the player's name and colour
        setlists.json               this device's setlist changes
        <score-id>.json             this device's shared marks on one score
```

**Each device writes only to its own folder.** Two people can mark the same bar at the same time, or while offline, without overwriting each other. The app combines everyone's files when it displays a score.

`group.json` is the exception. Only the leader's device writes it.

## Mark format

```json
{
  "id": "0193f2c4-7a1e-7c55-9d0b-4b1f6a2e8c11",
  "type": "chord",
  "author": "member-7",
  "visibility": "shared",
  "updated": "2027-01-14T19:22:08.114Z/0003/device-a",
  "deleted": false,
  "anchor": {
    "page": 2,
    "pageHash": "b81d...",
    "x": 0.412,
    "y": 0.187,
    "bar": null,
    "beat": null
  },
  "style": { "color": "#C2261D", "size": 0.018 },
  "data": { "root": "F", "accidental": "sharp", "quality": "m7", "bass": null },
  "origin": "manual"
}
```

- **Types:** `stroke`, `highlight`, `text`, `stamp`, `chord`, `notePatch`, `shape`, `jump`.
- **Position:** `x`, `y` and `size` are fractions of the page width. Marks therefore line up on every screen size, zoom level and margin crop.
- **Page hash:** identifies the page by its appearance. If someone uploads a corrected PDF, marks follow pages that still match, and the app asks about the rest.
- **Bar and beat:** empty in the first version. They are in the format from the start so marks can later be shared across different parts.

## Merging

1. Collect every device's marks for the score.
2. For each mark `id`, keep the version with the newest `updated` value. It combines the clock time, a counter and the device ID, so all devices pick the same winner.
3. Deleted marks stay in the file with `"deleted": true`, so an offline device can't bring them back.
4. If the leader removes a mark, it stays removed, even if its author edits it later.
5. Ignore changes that the rules don't allow, such as a member editing someone else's mark.

The app enforces these rules, not Google Drive. Anyone with edit access to the folder could change the files by hand. That is acceptable for a group that trusts each other, but not for a public product.

## Keeping private marks private

- Private and unsorted marks are **never written to the group folder**, not even encrypted or flagged.
- They live in the local database and are backed up to the player's own hidden app folder, so they follow the player between devices.
- Unsharing a mark leaves only its `id` and a deleted flag in the shared file. The drawing is removed. The author keeps a private copy under a new `id`, so the deletion doesn't remove it too. Google Drive may keep older versions of the file for a time.
- One function builds everything uploaded to the group. An automated test checks that it never outputs a mark that isn't shared.

## Sync timing

| Moment | What happens |
| --- | --- |
| Score open, online | Check the group folder for changes every 15 seconds |
| A mark is shared | Upload after 3 seconds without further changes |
| App opened, or a setlist chosen | Full check, and download any missing scores |
| Offline | Changes wait and upload on reconnect |

If the group wants marks to appear instantly, a small relay server can be added later. The file format stays the same.

## Marks across different parts

To place a mark at the same bar in every part, each PDF needs a **bar map**: the page position of every bar.

1. Detect barlines automatically where possible.
2. Show the result for correction: tap to add or remove a barline, and set the starting bar number.
3. Store the corrected map in the group folder, so only one person does this per file.

Marks such as cuts, repeats, solos and tempo changes can then be shared "by bar". Freehand drawings stay tied to their own file, because the notes around them differ.
