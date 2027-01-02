# Roadmap

## Built

The first version, tested with several players in separate browsers, online and off:

- Reading: one or two pages, pedals, margin trimming, performance mode, offline scores
- Marking: the main tools in the [spec](01-product-spec.md#marking-up-a-score), with undo
- Sharing: private, shared and unsorted marks, the sorting screen, hiding others' marks, a leader who can remove marks
- Chords: typed by hand, or loaded from the chord tools' files

- Setlists: your own, the group's, and linked ones, played straight through
- [Collections](09-drive-and-collections.md), and adding, replacing and sorting scores in the app
- Scores in the app's own storage, or a Google Drive folder
- Hosting: a container for Google Cloud Run, scores from a shared Google Drive folder, and a script that sets it up. Not yet tried on a real Google project

Every whole-app test runs as a computer, as an Android tablet and as an iPad. The iPad one uses WebKit, the engine Safari is built on, which is close to a real iPad but not the same.

## Try first, on real devices

[The tablet checklist](06-tablet-checklist.md) covers what those tests can't: how the pen feels, a resting palm, real pedals, speed on an older tablet, and opening the app offline on an iPad. Pen feel could change the plan, so it comes before building much more.

## Next, in order

1. **Going live.** [Follow the steps](08-go-live.md) and try it with the group. This brings https.
2. **Joining the PDF manager.** Login, parts, and concerts as setlists: see [the integration](05-pdf-manager.md). This also brings one person on several devices, and removing someone from a group.
3. **Sharing by bar.** A map of where each bar is on each part, found automatically and corrected by hand. Then a cut at bar 42 appears at bar 42 in every part.
4. **Export a PDF with marks**, for printing or for someone without the app.
5. **Chords from MusicXML**, and running the chord tools from the app.
6. **Smaller things:** images as scores, half-page turns, tap-to-jump repeats, transposed chords, dark pages, a metronome.

## Risks

| Risk | Response |
| --- | --- |
| Pen delay in a browser puts musicians off | Test before building more. A native layer is possible without starting again |
| A private mark is shared by mistake | Unsorted by default, and [three separate safeguards](02-architecture.md#keeping-private-marks-private) |
| iPads clear a website's storage when it isn't used | The app asks the browser to keep it. Installing it, or an app store version, is safer. Shared marks are on the server either way; private ones aren't yet |
| The server's computer is lost | At home, back up its `.score-viewer` folder. Hosted, the database is backed up daily |
| Someone replaces a PDF with a new edition | The app warns anyone with marks on it |
| Sharing purchased scores breaks their licence | The group checks it owns enough copies |

## Decided

- **Hosting:** Google Cloud Run, in the PDF manager's project but with its own database. The `main` branch is the group's app, and `dev` is a separate one for trying changes.
- **Who it's for:** one small group now, with a paid product in mind.
- **Same PDF or separate parts:** both. The Celtic tunes are one PDF for everyone, and the manager's bands have separate parts.
- **Who can remove a shared mark:** its author and the leader.
- **Setlists:** they come from the PDF manager when it is linked, and can always be made here too.
- **Devices:** Android and Apple tablets, both.

## Still open

1. Which pens and pedals does the group have, and how old is the oldest tablet?
2. Which part should a linked setlist open for someone whose section has several?
