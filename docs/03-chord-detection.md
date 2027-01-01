# Chord detection

Automatic chords are realistic for clean digital scores and unreliable for scans. The app therefore treats every detected chord as a suggestion that a person accepts, edits or deletes. Fast manual chord entry comes first and works on everything.

## How it depends on the file

| Source | Method | Expected quality |
| --- | --- | --- |
| MusicXML companion file, exported from MuseScore, Sibelius or Dorico | Read the notes, and any chord symbols, directly | Best. The notes are exact |
| PDF exported from notation software | Read note symbols and their exact positions from the PDF itself | Promising but untested. Needs an experiment |
| Scanned or photographed music | Optical music recognition (OMR) | Poor to fair. Expect many corrections |

### Why scans are hard

A [2026 study](https://arxiv.org/pdf/2607.05769) compared recognition systems on string quartets. The figures are error scores, so lower is better and 0 is perfect:

| System | Clean digital pages | Camera images |
| --- | --- | --- |
| Legato 2 (research model) | 17.1 | 31.6 |
| Audiveris (open source) | 64.6 | 75.4 |
| Gemini 3.1 Pro (general AI model) | 93.5 | 94.1 |

The paper promises data and code on publication. We haven't confirmed that the model itself will be available, or under what licence.

## What exists already

A separate project has chord tools that read scanned tunes and write a chord file for each PDF. The app loads those files: see [the README](../README.md#add-the-chord-files). On the jigs it was tested with, that project reported matching about 73% of its reference chords, or 84% counting chords that share two of three notes. That is good enough to start from, with a person checking.

The tools run on their own, outside this app. One of them, homr, has an AGPL licence, so building it into a hosted service would mean offering users that service's source code. Keeping the tools separate and passing only the chord file avoids tying the app to it.

## Limits worth knowing

- **A single melody line doesn't determine its chords.** Many harmonies fit the same tune. Detection needs a score with the harmony written out, such as piano, guitar, choir or a full score. On a single part, the tool should say so rather than guess.
- **Some chords are ambiguous.** C6 and Am7 contain the same notes. The bass note and surrounding key help, but don't always settle it.
- **Passing notes confuse simple methods.** The analysis has to decide which notes belong to the chord.

## How it works

```mermaid
flowchart LR
    A[Score file] --> B{What kind?}
    B -->|MusicXML| E[Notes by bar and beat]
    B -->|Digital PDF| C[Read note symbols<br/>from the PDF]
    B -->|Scan| D[Music recognition]
    C --> E
    D --> E
    E --> F[Match notes to chords]
    F --> G[Suggested chords<br/>with confidence]
    G --> H[Person reviews]
    H -->|Accept or edit| I[Normal chord marks]
    H -->|Reject| J[Removed]
```

**Matching notes to chords**

1. Split each bar into beats and collect the notes sounding on each, weighted by length and by whether they are in the bass.
2. Score them against chord templates: major, minor, 7, maj7, m7, dim, half-diminished, aug, sus and 6.
3. Favour chords that fit the key, and avoid changing chord more often than the music suggests.
4. Place each symbol above the staff at the right beat, with a confidence value.

**Reviewing suggestions**

- Suggestions appear in a lighter colour, with low-confidence ones marked "?".
- Tap one to accept it, pick from the next most likely chords, retype it or delete it. "Accept all on this page" handles clean results.
- Accepted chords become ordinary marks with the usual private and shared choices.
- Suggestions that haven't been accepted are never shared.

**Display options:** letter names, Nashville numbers or Roman numerals, plus transposition for capo and for B♭, E♭ and F instruments. Only the display changes, not the stored chord.

## Where it runs

Recognition tools are mostly Python or Java programs, and too heavy to assume they will run on a tablet. Detection therefore runs as a small **helper program on a laptop**: choose a score, wait, and review the suggestions there. Accepted chords can then be shared to everyone's tablets. This needs no server.

MusicXML analysis is light enough to move into the app itself later.

### Recognition tools to test

| Tool | Strengths | Concerns |
| --- | --- | --- |
| [Audiveris](https://github.com/Audiveris/audiveris) | Mature, has a correction editor, exports MusicXML | [AGPL licence](https://en.wikipedia.org/wiki/Audiveris): keep it a separate program and check the terms before distributing |
| [homr](https://github.com/liebharc/homr) | Built for photos, outputs MusicXML | Focuses on pitch and rhythm only. Check the licence |
| [oemer](https://github.com/BreezeWhite/oemer) | Handles skewed photos | Takes [3 to 5 minutes](https://pypi.org/project/oemer/) with a graphics card. Not suited to handwriting |
| Legato 2 | Best published accuracy above | Availability unknown |

Recognition output doesn't always say where each note sits on the page. Placing chords accurately may also need the bar map from the [architecture](02-architecture.md#marks-across-different-parts).

## Build order and go/no-go test

1. ~~Manual chord entry in the app.~~ Built.
2. ~~Loading the chord tools' files.~~ Built.
3. Chords from MusicXML files.
4. Experiment: read notes directly from digital PDFs.
5. Running the chord tools from the app, for new scans.

For steps 4 and 5, take 20 scores from the group's own library and have a musician write the correct chords.

| Result | Action |
| --- | --- |
| 80% or more of chords correct | Ship it as a standard feature |
| 50% to 80% | Ship it labelled experimental |
| Below 50% | Leave it out. Correcting the output would take longer than typing the chords |

These thresholds are a starting judgement. Adjust them after timing how long real corrections take.
