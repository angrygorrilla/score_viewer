# Roadmap

Each phase ends with something the group can use. The riskiest assumptions are tested first, in phase 0, before any real app code is written.

```mermaid
flowchart LR
    P0[0. Experiments] --> P1[1. Reader]
    P1 --> P2[2. Marking]
    P2 --> P3[3. Group sharing]
    P3 --> P4[4. Chords]
    P3 --> P5[5. Different parts]
    P4 --> P6[6. Scans and extras]
    P5 --> P6
```

## Phase 0: experiments

Small throwaway tests on real devices: one iPad with a Pencil, one Android tablet with a pen, and one laptop.

| Question | Test | Pass | If it fails |
| --- | --- | --- | --- |
| Can members read and write in a shared Drive folder? | Two Google accounts, one shared folder, each reading the other's files | Works after one sign-in, and still works after 8 days | Use a small server for marks |
| Would less Drive permission be enough? | Try `drive.readonly` with `drive.file` for writing into the shared folder | New files can be created there | Use the full `drive` permission, as planned |
| Does ink feel good? | Write quickly on a score with each pen | Musicians don't notice lag, and a resting palm leaves no marks | Use each platform's native ink layer inside Flutter |
| Are page turns instant? | A 100-page scanned PDF in two-page view | Next page appears in under 100 ms | Prepare more pages in advance, at lower resolution |
| Do pedals work? | At least two pedal brands on iPad and Android | No missed or doubled turns in 100 presses | Add a direct connection for that brand |

## Phase 1: reader

- Connect to the group folder, browse scores, download for offline use
- One-page and two-page layouts, tap, swipe, keyboard and pedal turns
- Margin crop, performance mode, setlists on one device
- Import images as PDFs

**Done when:** one member plays a full rehearsal from the app, offline, without going back to paper.

## Phase 2: marking

- Pen, highlighter, eraser, colours, text, stamps, select, undo and redo
- Manual chord entry
- Finger and pen modes
- Unsorted, private and shared states in the data, though nothing is shared yet
- Private marks backed up and synced between one person's devices
- Export PDF with marks

**Done when:** marks made on a tablet line up exactly on a phone and a laptop.

## Phase 3: group sharing

- Create and join a group
- Shared marks and shared setlists
- Review marks screen, on leaving a song and at the end of a setlist
- Show or hide marks by person and by type

**Done when:** the whole group uses it for a rehearsal, including one member who is offline and syncs later, with no lost marks and no private marks exposed.

**This is the first complete version.**

## Phase 4: chords

- Chord helper for MusicXML files
- Suggestion review
- Transposition and number display
- Digital PDF experiment, with the go/no-go test in [Chord detection](03-chord-detection.md#build-order-and-gono-go-test)

## Phase 5: different parts

- Bar maps, with automatic detection and manual correction
- Sharing marks by bar number across parts
- Tap-to-jump repeats

If the group plays from separate parts, do this phase before phase 4.

## Phase 6: scans and extras

- Chord suggestions on scanned music, if the test supports it
- Follow the leader, half-page turns, dark mode, metronome
- Word, Google Docs and ChordPro files
- Other storage services

## Getting it onto devices

| Platform | For the group | For a public release |
| --- | --- | --- |
| iPad and iPhone | TestFlight, which needs a paid Apple developer account. Check current tester limits and build expiry | App Store review |
| Android | Install file sent directly, or a Play testing track | A new personal Play account must first run a closed test with [12 testers for 14 days](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en) |
| Mac and Windows | Direct download | Signed installers |

A public release also needs the Google verification described in [Architecture](02-architecture.md#google-drive-access).

## Risks

| Risk | Impact | Response |
| --- | --- | --- |
| Google restricts or refuses the broad Drive permission | Sharing stops working | Storage interface allows a switch to a server. Test first, in phase 0 |
| A private mark is shared by mistake | Lost trust | Unsorted by default, one upload function, automated tests |
| Pen feels laggy | Musicians stop using it | Test first. Native ink layer as the fallback |
| Chord detection is too inaccurate | Wasted effort | Manual entry comes first, and the test decides |
| Someone replaces a PDF with a new edition | Marks land in the wrong place | Page matching, and the app asks when unsure |
| A crash during a performance | Serious for the player | Offline by default, no sync in performance mode, reopens on the same page |
| Sharing purchased scores breaks their licence | Legal exposure for the group | Check that the group owns enough copies. The app gives access only through the group's own folder |

## Open questions

The first two change the plan. The rest can be settled along the way.

1. **Does everyone read the same PDF, or separate parts?** The plan assumes the same PDF. Separate parts would move phase 5 ahead of phase 4.
2. **Is this for one group, or a public product?** The plan assumes one group or a few, under 100 people. A public product would need a server from phase 3.
3. Which devices, pens and pedals does the group own? These decide what to test in phase 0.
4. Are the scores mostly digital PDFs or scans? This decides how much chord detection can offer.
5. Should any member be able to remove a shared mark, or only its author and the leader?
6. Does anyone have a Mac for Apple builds?
