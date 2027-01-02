# Score Viewer

A sheet music reader for tablets, phones and laptops, where a group shares the markings they make on a score.

**Status:** the first version works for a small group. See [what is built](docs/04-roadmap.md) and what comes next.

- Opens PDFs, scans included, and keeps them on the device for playing offline.
- Turns pages by tap, swipe, keyboard or Bluetooth pedal, with one or two pages showing.
- Draws with a finger, pen or mouse: pen, highlighter, eraser, text, chords and music symbols.
- After a song, asks which of your new marks are for the group and which are just for you.
- Shows other people's shared marks on your copy within seconds.
- Plays setlists straight through, from one song to the next. Make your own, share one with the group, or play one that comes from a linked app.
- Loads chord files made by the chord tools, as marks you can change, share or delete.

## Run it for your group

There are two ways:

- **[On Google Cloud Run](docs/08-go-live.md)**, with the scores in a Google Drive folder. Best for real use: it works from anywhere, and tablets can open the app with no connection.
- **On a computer at home**, as below. Good for trying it out.

One computer holds the scores and everyone else connects to it. That computer needs [Python 3.11 or newer](https://www.python.org/downloads/) and [Node.js 22](https://nodejs.org/).

**The first time**, in this folder (Windows PowerShell):

```powershell
npm --prefix app install
npm --prefix app run build
python -m venv .venv
.venv\Scripts\python -m pip install -r server\requirements.txt
```

**Each time**, give it the folder your PDFs are in:

```powershell
cd server
..\.venv\Scripts\python -m score_server --scores "D:\Music\Celtic Music" --name "Our band"
```

It prints an address, a group code and a leader code. On each device on the same Wi-Fi, open the address, then type a name and the group code. Whoever runs the group uses the leader code, which also lets them remove anyone's shared marks. If Windows asks about the firewall, allow private networks.

Members and marks are kept in `.score-viewer` in your home folder. Back that folder up. The PDFs are never changed.

### What works over home Wi-Fi

Browsers allow some features only on secure (https) addresses, and a home address isn't one.

| | Home Wi-Fi address | Hosted with https |
| --- | --- | --- |
| Reading, marking, sharing, pedals | Yes | Yes |
| Changes made while the server is off | Sent when it is back, if the page stayed open | Sent when it is back |
| Opening the app with no connection | No | Yes |
| Keeping the screen awake | No: set the tablet not to sleep | Yes |
| Installing it as an app | Shortcut only | Yes |

For a gig, [hosting](docs/07-hosting.md) is the better choice.

## Try it on your tablets

Android and iPad tablets both work from the browser: Chrome on Android, Safari on an iPad. [The tablet checklist](docs/06-tablet-checklist.md) takes about ten minutes and covers what automated tests can't, mainly how the pen feels.

## Make a setlist

Press **New setlist**, or **Make a setlist** beside a folder to start from everything in it. Add songs, drag them into order, and note how to play each one. For a binder, give the pages to play, such as 37 to 38.

Under **Who is it for?**, choose yourself or the group. Anyone in the group can change a group setlist. If two people change it at once, the first change stands and the other person's version is kept as a list of their own.

While playing, turning past the last page opens the next song. The app asks about your new marks once, when you leave the setlist.

## Add the chord files

In the score list, press **Add chord files** and choose the `.json` files from the chord tools' "For score viewer" folder. Each goes to the score with the same name. Only you see the chords until you press **Sort marks** and share them.

## Work on it

Put changes on the `dev` branch, which deploys to the dev app. Merging `dev` into `main` releases them to the group: see [Go live](docs/08-go-live.md#every-change-after-this).

| Folder | What is in it |
| --- | --- |
| `app/src/core` | The rules: marks, merging, page turns, pedals, chords. No screens |
| `app/src/data` | Storage on the device, syncing, undo, PDF drawing |
| `app/src/ui` | The screens (React) |
| `server/score_server` | The group's API, as a Flask blueprint, and a small server to run it |
| `deploy` | Puts it on Google Cloud Run |
| `docs` | The plan, and the hosting guide |

```powershell
npm --prefix app run dev       # the app on http://localhost:5173, with the server running on port 5050
npm --prefix app test          # rules, syncing and undo
.venv\Scripts\python -m pip install -r server\requirements-hosted.txt
.venv\Scripts\python -m unittest discover -s server\tests
.venv\Scripts\python -m unittest discover -s deploy
```

The server tests use SQLite. GitHub runs them again on a Firestore emulator, then builds the container and tries it.

The whole-app tests run the real server with several players in separate browsers, as a computer, an Android tablet and an iPad. They need `npx playwright install chromium webkit` once, in `app`. Add `-- --project=ipad` to run only one of them:

```powershell
$env:PYTHON = "$PWD\.venv\Scripts\python.exe"; npm --prefix app run e2e
```

## The plan

1. [Product spec](docs/01-product-spec.md): every feature, and which are built
2. [Architecture](docs/02-architecture.md): how it works, and why
3. [Chord detection](docs/03-chord-detection.md): what is realistic for scans and digital scores
4. [Roadmap](docs/04-roadmap.md): what is done, what is next, risks and open questions
5. [Joining Band PDF Manager](docs/05-pdf-manager.md): the integration, and the path to a paid product
6. [Tablet checklist](docs/06-tablet-checklist.md): what to try on real devices
7. [Hosting](docs/07-hosting.md): how it runs on Google Cloud, what it costs, and looking after it
8. [Go live](docs/08-go-live.md): the steps, from nothing to the group using it
9. [Where scores are kept](docs/09-drive-and-collections.md): the app's own storage or Google Drive, and sorting into collections
