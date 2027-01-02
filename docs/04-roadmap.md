# Roadmap

## Built

The first version, tested with several players in separate browsers, online and off:

- Reading: one or two pages, pedals, margin trimming, performance mode, offline scores
- Marking: the main tools in the [spec](01-product-spec.md#marking-up-a-score), with undo
- Sharing: private, shared and unsorted marks, the sorting screen, hiding others' marks, a leader who can remove marks
- Chords: typed by hand, or loaded from the chord tools' files

## Try first, on real devices

All testing so far was in Chromium on a computer, with simulated pens and pedals. These need real hardware, and could change the plan:

| Question | Test | If it fails |
| --- | --- | --- |
| Does the pen feel good? | Write quickly on a score, with each tablet and pen the group owns | A native drawing layer on that platform |
| Does a resting palm leave marks? | Write for a minute with a hand on the glass | Adjust how long touches are ignored after the pen |
| Do the pedals work? | 100 presses, with each pedal, on iPad and Android | Teach the key in settings, or support that pedal directly |
| Is it quick enough on the oldest tablet? | Turn through the largest binder | Draw pages ahead at lower sharpness |
| Does Safari behave? | The whole app on an iPad | Fix what it shows |

## Next, in order

1. **Setlists.** Ordered songs shared with the group, where the end of one song leads to the next, and marks are sorted once at the end.
2. **Joining the PDF manager.** Login, parts and hosting: see [the integration](05-pdf-manager.md). This also brings https, and one person on several devices.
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
| The server's computer is lost | Back up its `.score-viewer` folder. Hosting with the manager removes this risk |
| Someone replaces a PDF with a new edition | The app warns anyone with marks on it |
| Sharing purchased scores breaks their licence | The group checks it owns enough copies |

## Decided

- **Who it's for:** one small group now, with a paid product in mind.
- **Same PDF or separate parts:** both. The Celtic tunes are one PDF for everyone, and the manager's bands have separate parts.
- **Who can remove a shared mark:** its author and the leader.

## Still open

1. Which tablets, pens and pedals does the group have?
2. Should joining the manager come before setlists? It should if the group needs the app away from home soon.
