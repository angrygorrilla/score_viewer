# Where scores are kept, and sorting them

Each group keeps its scores in one of two places. The app works the same with either, and a group can move.

| | **The app's own storage** | **A Google Drive folder** |
| --- | --- | --- |
| Add scores in the app | Yes, on any device | Not yet: put the PDF in the folder |
| Replace a PDF and keep its marks | Yes | In Drive: **Manage versions**, then **Upload new version** |
| Move, rename, take out and put back | Yes | Yes, once the folder is shared with the app as an **Editor** |
| Google sign-in or sharing | None | Share the folder with the app's address |
| Files also open outside the app | No | Yes |
| Whose storage it uses | The Google Cloud project's | The folder owner's Drive |

**Use the app's own storage** unless the group already works in Drive and wants to keep doing so.

## Collections

A collection is a folder: `Jigs`, or `Jigs/Session` for one inside another. The bar above the list shows one at a time, and a search looks in all of them. A score is in one collection. To have a tune in several lists, use setlists.

The leader presses **Organize** to select scores, then moves, renames or removes them. Removing deletes nothing: **Removed scores** puts them back with their marks.

**Add scores** is the leader's to begin with. In the members panel, the leader can let everyone add. Only the leader can replace a score. **Give to the group** does the same for a PDF that was only on one device, and takes its marks along to be sorted.

## Using the app's own storage

These run in [Cloud Shell](https://console.cloud.google.com/?cloudshell=true&project=band-pdf-manager). For the dev app, write `--app dev`.

- **A new group:** leave out `--folder`. Then join with the leader code, and press **Add scores**.

  ```bash
  python3 deploy/deploy.py group --app prod --name "Our band"
  ```

- **A group that is in Drive now:** this copies its scores in, as the same scores. Marks and setlists stay, and nobody has to download anything again. The files in Drive are left alone.

  ```bash
  python3 deploy/deploy.py leave-drive --app prod --group ID
  ```

An app that was set up before this existed needs `python3 deploy/deploy.py setup` once more, to make the bucket. That is safe to repeat.

## Using a Google Drive folder

Share it with the app's address as an **Editor** to sort scores in the app, or as a **Viewer** for reading only. Then check that Google allows it. This moves one score and puts it back:

```bash
python3 deploy/deploy.py try-drive --app dev --group ID
```

Google lets some files be moved only by their owner, so a folder with files from several people may allow only some moves.

**Adding to Drive from the app** would need the leader to sign in to Google, because Google gives the app's own address no storage in Drive. The plan is the manager's way: a connection limited to files the app makes (`drive.file`). It hasn't been built, since the app's own storage does the job with no sign-in. It comes with [joining the manager](05-pdf-manager.md), whose connection can be used.

## Why Cloud Storage

Compared in January 2027, for a store that isn't tied to anyone's Drive. Prices are per month.

| | Storage | Sending to devices | For this app |
| --- | --- | --- | --- |
| **Google Cloud Storage** | [$0.020 per GB](https://cloud.google.com/storage/docs/pricing) | [$0.12 per GB](https://cloud.google.com/storage/pricing-examples) | **Chosen.** Same project, bill and permissions as the rest. No key to store |
| Cloudflare R2 | 10 GB free, then [$0.0185 per GB](https://upstash.com/kb/best-cloudflare-r2-alternatives.md) from March 2027 | Free | Best if there are ever many groups downloading a lot. Needs another account, and a key |
| Backblaze B2 | 10 GB free, then [$0.00695 per GB](https://upstash.com/kb/best-cloudflare-r2-alternatives.md) | Free up to three times what is stored | Cheapest to store in. Another account, and a key |
| Amazon S3 | [$0.023 per GB](https://upstash.com/kb/best-cloudflare-r2-alternatives.md) | 100 GB free, then $0.09 per GB | Nothing it does better here |
| Dropbox or OneDrive | | | Someone's personal drive again, with its own sign-in |

A thousand scores of 1 MB each are about 1 GB: 2 cents a month to keep, and about 12 cents for each device that downloads them all, once. At this size the price hardly matters, so the simplest one wins.

**It isn't a trap.** All the code that knows about Cloud Storage is one class of four methods, `Bucket` in [files.py](../server/score_server/files.py). R2, B2 and S3 speak one common language, so one more class would cover all three.

## How it is kept safe

- The bucket can't be made public. PDFs are sent only through the server, to members of the group they belong to.
- The app never deletes a score, and keeps the older versions. Should something be deleted anyway, Google can bring it back for 30 days.
- The list of scores is in the database, which is backed up daily for the prod app.
- A PDF can be up to 200 MB. It goes up in pieces, and is refused if it doesn't arrive whole.

## Not done yet

- Seeing or going back to an older version of a PDF. They are kept, but there is no screen for it.
- Renaming a whole collection at once. Until then: show it, **Select all**, and move them to the new name.
- Downloading all of a group's scores as files, to take elsewhere.
- Marks don't shift to fit a new edition with a different layout. The app says when a PDF has changed.
