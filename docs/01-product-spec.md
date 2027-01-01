# Product spec

Priorities: **P1** is needed for the first version the group uses. **P2** comes soon after. **P3** is later or optional. **Built** means it is in the app now.

## Reading and playing

| Feature | Details | Priority |
| --- | --- | --- |
| Page layouts | One page, two pages side by side, or automatic by screen orientation | Built |
| Two-page options | First page alone as a cover, so left and right pages match the printed book | Built |
| Page turns | Tap the left or right side, swipe, keyboard keys | Built |
| Turn size | In two-page view, move by one page or by two | Built |
| Bluetooth pedal | Next and back, plus a "press your pedal now" setup screen | Built |
| Performance mode | Full screen, screen stays awake, drawing locked, no pop-ups | Built |
| Margin crop | Trim white margins to make the music larger. Display only; the file is unchanged | Built |
| Offline use | Every score in the current setlist is downloaded ahead of time | Built: a setlist's scores download when it is opened, and one button gets every score |
| Setlists | Songs in playing order, with notes, headings and page ranges. Turning past the last page opens the next song. [More below](#setlists) | Built |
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

## Setlists

| Kind | Who sees it | Who can change it |
| --- | --- | --- |
| **Just yours** | Only you, on this device | You |
| **The group's** | Everyone in the group | Everyone. Only its author or the leader can delete it |
| **Linked** | Each member, with their own parts | Nobody here: it follows the concert in Band PDF Manager. Anyone can copy it and change the copy |

- Setlists work without the manager, and without a group. With the manager linked, extra ones can be made beside its concerts.
- A group setlist can only hold the group's scores. Your own can also hold PDFs that are only on your device.
- Two people can change a group setlist at once. The first change to arrive stands. The other person is told, and their version is kept as their own list.

## Marking up a score

| Tool | Details | Priority |
| --- | --- | --- |
| Pen | Colour and thickness, with line width following pen pressure where supported | Built |
| Highlighter | Transparent, drawn behind the notes so they stay readable | Built |
| Eraser | Rubs out the strokes it touches, and other marks whole. Uses the pen's eraser end where there is one | Built, except the pen's own eraser end |
| Colour picker | Preset row, full picker and recent colours | Built |
| Select | Lasso or tap, then move, resize, recolour, delete, or change who sees it | Built |
| Undo and redo | Per score | Built |
| Text | Typed notes with size and colour | Built |
| Chord symbols | Quick-entry palette: root, quality, extension, bass note | Built |
| Music stamps | Repeats, segno, coda, solo, tacet, cuts, breath, fermata, dynamics, accidentals, bowings | Built |
| Changed note | A white patch over the old note plus a new notehead, saved as one mark | Built as separate stamps: white patch, notehead, accidental |
| Shapes | Straight line, box, circle, slur, hairpin | P2 |

### Finger and pen

- Until a pen is used, fingers draw. Once the app sees a pen, the pen draws and fingers turn pages and zoom. This also stops a resting palm from leaving marks.
- A "draw with finger" switch is available for people without a pen. Two fingers then scroll and zoom.
- Strokes drawn close together in time and position are grouped into one mark. A handwritten word is one item to share or delete, not twelve strokes.

## Private and shared marks

Every mark has one of three states:

| State | Who sees it | How it looks to its author |
| --- | --- | --- |
| **Unsorted** | Only the author | Counted on the **Sort marks** button |
| **Private** | Only the author. For now, only on the device they made it on | **Just me** when selected |
| **Shared** | Everyone in the group | **The group** when selected. Others see the author's name |

New marks start as unsorted. A switch in the tool choices and settings changes this to "Just me" or "The group".

```mermaid
flowchart LR
    A[Draw a mark] --> B{New marks are for}
    B -->|Decide later, the default| C[Unsorted]
    B -->|The group| E[Shared]
    B -->|Just me| D[Private]
    C --> F[Sorting screen]
    F -->|Share| E
    F -->|Keep| D
    F -->|Delete| G[Deleted]
    E -->|Unshare| D
    D -->|Share| E
```

### The sorting screen

It opens in three ways:

1. When leaving a song that has unsorted marks. **Decide the rest later** skips it.
2. From the **Sort marks** button on the score, at any time.
3. From the score list, where each score with unsorted marks says how many.

In a setlist it waits until you leave the set, then goes through each score you marked.

On the screen, the player:

- sees the page with only their own unsorted marks highlighted;
- taps a mark, or drags around several, and chooses **Share**, **Keep private** or **Delete**;
- can sort them all at once, undo a slip, or leave the rest for later. Nothing is sent until the screen closes.

### What other players see

- Shared marks appear on their copy within about 15 seconds when both devices are online, or at the next connection.
- A short notice says who added marks and on which page. Performance mode hides the notice.
- They can hide shared marks by person, hide generated chords, or hide single marks, without affecting anyone else.
- They can copy a shared mark into their own private marks and change the copy.

### Who can change what

| Action | Author | Other members | Group leader |
| --- | --- | --- | --- |
| Edit or move a shared mark | Yes | No | No |
| Remove a shared mark for everyone | Yes | No | Yes |
| Hide a shared mark for themselves | Yes | Yes | Yes |

Unsharing removes a mark from other players' screens at their next sync. It can't undo someone having already seen or copied it.

### Players with different parts

If everyone reads the same PDF, a mark on page 2 lands in the same place for everyone. If players have separate parts, such as a violin PDF and a cello PDF, page positions don't match.

- **Now:** marks are shared between people using the same file, such as everyone on Trumpet 2.
- **Next:** a mark can be attached to a bar number. A cut at bar 42 then appears at bar 42 in every part. This needs a bar map for each file, described in [Architecture](02-architecture.md#marks-across-different-parts).

## File formats

| Format | How it is handled | Priority |
| --- | --- | --- |
| PDF | Opened directly | Built |
| JPG, PNG, HEIC | Converted to PDF on import, including camera photos of paper music | P1, not built yet |
| Word and Google Docs | Converted to PDF through Google Drive on import. Useful for lyric and chord sheets | P2 |
| MusicXML | Attached to a PDF as a companion file, to give accurate chords and bar numbers | P2 |
| ChordPro | Displayed as a chord sheet with transposition | P3 |

**P2:** an "Export PDF with marks" option produces a flat copy for printing, or for someone without the app. The exporter chooses whether private marks are included.
