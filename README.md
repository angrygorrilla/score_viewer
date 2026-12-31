# Score Viewer

A sheet music reader for tablets, phones and laptops, where a group can share the markings they make on a score.

**Status:** planning. There is no code yet.

## What it does

- Opens PDF scores from a shared Google Drive folder and keeps them available offline.
- Turns pages by tap, swipe, keyboard or Bluetooth pedal, with one-page and two-page layouts.
- Lets each player draw on the score with a finger or a pen: pen, highlighter, eraser, colours, text, music symbols and chords.
- Lets each player choose which marks are private and which go to the group, during playing or afterwards.
- Suggests chord symbols automatically. Each one can be edited, moved or deleted like any other mark.

## Main decisions

| Decision | Choice | Why |
| --- | --- | --- |
| App framework | Flutter | One codebase for iPad, iPhone, Android, Mac and Windows |
| Group storage | A shared Google Drive folder, with no server of our own | Free to run, and the group already controls who has access |
| Google permission | Broad Drive access, kept as an unverified app for up to 100 users | The narrower permission would make every member pick every score by hand |
| Original scores | Never modified | Marks are a separate layer, so any mark can be hidden or undone |
| New marks | Start as "unsorted", visible only to the person who made them | Nothing reaches the group by accident |
| Automatic chords | Suggestions that a person accepts | Reading scanned music is still too error-prone to trust unreviewed |

## The plan

1. [Product spec](docs/01-product-spec.md): features, and how marking and sharing work
2. [Architecture](docs/02-architecture.md): framework, data format, Google Drive and syncing
3. [Chord detection](docs/03-chord-detection.md): what is realistic, and how to build it
4. [Roadmap](docs/04-roadmap.md): build order, early experiments, risks and open questions

## Before building: look at Newzik

[Newzik](https://newzik.com/en/ensemble) already offers shared and private annotations for ensembles. Its own pages mostly list [iOS and web](https://newzik.com/en/resources-sheet-music-app/sheet-music-app-conservatories), though [one page](https://newzik.com/en/resources-sheet-music-app/best-alternative-forscore) also lists Android. An hour with it will show whether it covers the group's needs, and which of its ideas are worth borrowing.

The reasons to build our own are full Android and laptop support, files that stay in the group's own Drive, no subscription, and the sort-your-marks-after-playing workflow.
