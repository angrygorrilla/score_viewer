# Product spec

Priorities: **P1** is needed for the first version the group uses. **P2** comes soon after. **P3** is later or optional.

## Reading and playing

| Feature | Details | Priority |
| --- | --- | --- |
| Page layouts | One page, two pages side by side, or automatic by screen orientation | P1 |
| Two-page options | First page alone as a cover, so left and right pages match the printed book | P1 |
| Page turns | Tap zones, swipe, on-screen next and back, keyboard keys | P1 |
| Turn size | In two-page view, move by one page or by two | P1 |
| Bluetooth pedal | Next and back, plus a "press your pedal now" setup screen | P1 |
| Performance mode | Full screen, screen stays awake, drawing locked, no pop-ups | P1 |
| Margin crop | Trim white margins to make the music larger. Display only; the file is unchanged | P1 |
| Offline use | Every score in the current setlist is downloaded ahead of time | P1 |
| Setlists | Ordered song lists, shared with the group. Next page at the end of a song opens the next song | P1 |
| Half-page turn | Shows the top of the next page above the bottom of the current one | P2 |
| Jumps | Tap a repeat, D.S. or coda mark to go to its target page | P2 |
| Dark mode | Inverted or sepia pages for dim stages | P2 |
| Metronome and tuner | Simple built-in versions | P3 |
| Follow the leader | One person's page turns move everyone's page | P3 |

### Pedals

Most page-turn pedals act as a Bluetooth keyboard. Common models send Page Up/Down, arrow keys, or Space/Enter, depending on their [mode](https://www.sweetwater.com/store/detail/FireflyBT--pageflip-firefly-bluetooth-page-turning-pedal). The app accepts all of these by default, and the setup screen can learn any other key.

Two behaviours need care:

- On iOS 15.1 and later, arrow keys can [move focus between buttons](https://help.musicnotes.com/hc/en-us/articles/205183375-Hands-Free-PageTurn-Support) instead of turning the page. The reader must capture these keys itself.
- Holding a pedal down can send repeated key presses. The app ignores repeats until the pedal is released.

## Marking up a score

| Tool | Details | Priority |
| --- | --- | --- |
| Pen | Colour and thickness, with line width following pen pressure where supported | P1 |
| Highlighter | Transparent, drawn behind the notes so they stay readable | P1 |
| Eraser | Whole mark or partial stroke. Uses the pen's eraser end where there is one | P1 |
| Colour picker | Preset row, full picker and recent colours | P1 |
| Select | Lasso or tap, then move, resize, recolour, delete, or change who sees it | P1 |
| Undo and redo | Per score | P1 |
| Text | Typed notes with size and colour | P1 |
| Chord symbols | Quick-entry palette: root, quality, extension, bass note | P1 |
| Music stamps | Repeats, segno, coda, solo, tacet, cuts, breath, fermata, dynamics, accidentals, bowings | P1 |
| Changed note | A white patch over the old note plus a new notehead, saved as one mark | P2 |
| Shapes | Straight line, box, circle, slur, hairpin | P2 |

### Finger and pen

- When the app detects a pen, the pen draws and fingers turn pages, scroll and zoom. This also stops a resting palm from leaving marks.
- A "draw with finger" switch is available for people without a pen. Two fingers then scroll and zoom.
- Strokes drawn close together in time and position are grouped into one mark. A handwritten word is one item to share or delete, not twelve strokes.

## Private and shared marks

Every mark has one of three states:

| State | Who sees it | How it looks to its author |
| --- | --- | --- |
| **Unsorted** | Only the author | Small dot at the corner |
| **Private** | Only the author, on all their devices | Lock icon when selected |
| **Shared** | Everyone in the group | Author's name when selected |

New marks start as unsorted. Each player can change their default to "share right away" or "keep private", and a switch on the toolbar changes it for the current song.

```mermaid
flowchart LR
    A[Draw a mark] --> B{Toolbar setting}
    B -->|Decide later, the default| C[Unsorted]
    B -->|Share right away| E[Shared]
    B -->|Keep private| D[Private]
    C --> F[Review marks screen]
    F -->|Share| E
    F -->|Keep| D
    F -->|Delete| G[Deleted]
    E -->|Unshare| D
    D -->|Share| E
```

### The review marks screen

It opens in three ways:

1. When leaving a song that has unsorted marks.
2. From a "Review marks" button at any time.
3. At the end of a setlist, covering every song played.

In performance mode it never appears between songs. The marks wait for the end of the setlist instead.

On the screen, the player:

- sees the page with only their own unsorted marks highlighted;
- taps a mark, or lassos several, and chooses **Share**, **Keep private** or **Delete**;
- can use **Share all**, **Keep all private** or **Decide later**.

### What other players see

- Shared marks appear on their copy within about 15 to 20 seconds when both devices are online, or at the next connection.
- A short notice says who added marks and on which page. Performance mode hides the notice.
- They can hide shared marks by person, by type or altogether, without affecting anyone else.
- They can copy a shared mark into their own private marks and change the copy.

### Who can change what

| Action | Author | Other members | Group leader |
| --- | --- | --- | --- |
| Edit or move a shared mark | Yes | No | No |
| Remove a shared mark for everyone | Yes | No | Yes |
| Hide a shared mark for themselves | Yes | Yes | Yes |
| Edit setlists | Yes | Yes | Yes |

Unsharing removes a mark from other players' screens at their next sync. It can't undo someone having already seen or copied it.

### Players with different parts

If everyone reads the same PDF, a mark on page 2 lands in the same place for everyone. If players have separate parts, such as a violin PDF and a cello PDF, page positions don't match.

- **First version:** marks are shared between people using the same file.
- **Later:** a mark can be attached to a bar number. A cut at bar 42 then appears at bar 42 in every part. This needs a bar map for each file, described in [Architecture](02-architecture.md#marks-across-different-parts).

## File formats

| Format | How it is handled | Priority |
| --- | --- | --- |
| PDF | Opened directly | P1 |
| JPG, PNG, HEIC | Converted to PDF on import, including camera photos of paper music | P1 |
| Word and Google Docs | Converted to PDF through Google Drive on import. Useful for lyric and chord sheets | P2 |
| MusicXML | Attached to a PDF as a companion file, to give accurate chords and bar numbers | P2 |
| ChordPro | Displayed as a chord sheet with transposition | P3 |

An "Export PDF with marks" option produces a flat copy for printing, or for someone without the app. The exporter chooses whether private marks are included.
