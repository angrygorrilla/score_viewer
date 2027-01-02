# Hosting

Score Viewer runs on Google Cloud Run, in the same Google project as Band PDF Manager. Scores are in the app's own storage or a Google Drive folder, [whichever each group chooses](09-drive-and-collections.md). For one small group it should cost well under $1 a month.

**To set it up, follow [Go live](08-go-live.md).** This page explains what that makes, what it costs and how to look after it.

There are two of everything below: **prod** for the group, and **dev** for trying changes first. Each has its own address, accounts, database and Drive folder. Neither can open the other's database, or Band PDF Manager's.

```mermaid
flowchart LR
    Tablets[Tablets, phones<br/>and laptops] <-->|https| Run["Cloud Run<br/>the app and its API"]
    Run <-->|members, shared marks,<br/>group setlists| DB[("Firestore<br/>prod is backed up daily")]
    Run <-->|PDFs| Bucket[(Cloud Storage)]
    Run <-->|or PDFs here| Drive[Google Drive folder,<br/>shared with the server]
    GitHub[GitHub, when a<br/>branch changes] -->|tested new version| Run
```

| | prod | dev |
| --- | --- | --- |
| Cloud Run service | `score-viewer` | `score-viewer-dev` |
| Firestore database | `reader` | `reader-dev` |
| Cloud Storage bucket | `band-pdf-manager-reader-scores` | `band-pdf-manager-reader-dev-scores` |
| Share Drive folders with | `reader-api@...` | `reader-api-dev@...` |

**Status:** the container, the Firestore storage and the check before each release are tested on every change, using Google's Firestore emulator. Both apps have been deployed. Google Drive and Cloud Storage have been tested only with stand-ins.

## Look after it

Run these in [Cloud Shell](https://console.cloud.google.com/?cloudshell=true&project=band-pdf-manager), in the `score_viewer` folder. `git pull` first brings the script up to date. For the dev app, write `--app dev`.

| To | Run |
| --- | --- |
| See whether both apps work, and where they are | `python3 deploy/deploy.py status` |
| See every group, with its codes | `python3 deploy/deploy.py groups --app prod` |
| Replace codes that have got out | `python3 deploy/deploy.py new-codes --app prod --group ID` |
| Move a group to another Drive folder | `python3 deploy/deploy.py folder --app prod --group ID --folder "https://..."` |
| Bring a group's scores out of Drive | `python3 deploy/deploy.py leave-drive --app prod --group ID` |
| Go back to the version before | `python3 deploy/deploy.py undo --app prod` |
| Read the server's log | `gcloud run services logs read score-viewer --region=us-east1 --project band-pdf-manager` |

New codes stop new people joining. They don't put out anyone who has already joined.

New and changed PDFs appear within a minute or two. If Google Drive can't be read, the app says so and every tablet keeps the scores it has.

### How a release works

GitHub builds the new version and starts it beside the old one, at an address of its own. It checks that the app is there, the server answers and the database can be read. Only then is everyone moved over. No key is stored on GitHub: Google recognises this repository's two branches, and `dev` can't touch the prod app.

To stop deploying for a while, change the repository variable `DEPLOY` to `off`.

### Restore a backup

Google restores a backup into a new database, so the app is then pointed at that:

```bash
gcloud firestore backups list --project band-pdf-manager
gcloud firestore databases restore --source-backup=BACKUP_NAME --destination-database=reader-2 --project band-pdf-manager
python3 deploy/deploy.py setup --app prod --database reader-2
```

Then, in `deploy/deploy.py`, change `"prod": "reader"` under `DATABASES` to `"prod": "reader-2"`, and release that as usual. Try this once before anyone relies on it.

Private marks are only on each player's device, so no backup holds them.

## Choose the address first

A browser keeps what it stores under the web address. If the address changes later, everyone has to join again, and **private marks don't move**. Decide whether you want your own domain before the group starts using it. Cloud Run's own address, ending in `run.app`, is fine to keep.

## What it costs

Prices are Google's published ones, checked in January 2027. The use is an estimate: ten devices, a three-hour rehearsal each week, each checking for news every 10 seconds.

| | Price | Ten devices for a month |
| --- | --- | --- |
| [Cloud Run](https://cloud.google.com/run/pricing) | Free up to 2 million requests and 180,000 processor-seconds a month | About 46,000 requests: free |
| [Firestore](https://cloud.google.com/firestore/pricing) | $0.03 per 100,000 reads and $0.09 per 100,000 writes | A few cents |
| [Cloud Storage](https://cloud.google.com/storage/docs/pricing) | $0.020 per GB a month | A cent or two per thousand scores |
| Sending PDFs | 1 GiB a month free in North America, then charged by the GiB | Scores are kept on each tablet, so mostly the first month |

- Cloud Run's free amount is shared with everything else on the same billing account, Band PDF Manager included.
- At most two copies of each app's server run at once, which limits what a mistake or an attack could cost. `python3 deploy/deploy.py budget --amount 5` has Google email you as well.
- The dev app costs almost nothing, because nothing runs while nobody is using it. The last ten or so stored versions of each app may add a few cents.
- When nobody is using it, nothing runs. The first person in waits a few seconds for it to start. To avoid that, set `--min-instances=1` in `deploy.py`, which is charged around the clock.

## Why Cloud Run

| | Why, or why not |
| --- | --- |
| **Cloud Run** | The manager is already there, so joining the two later needs no move. It reads Drive without storing any password. Free when idle |
| Render | The free plan sleeps after 15 minutes and takes about a minute to wake. Paid from about $7 a month |
| Railway | From about $5 a month |
| Fly.io | About $2 to $5 a month for a small server that is always on |
| A computer at home | Free, and it works now: see [the README](../README.md#run-it-for-your-group). But without https, tablets can't open the app offline |

With any of the others, a key to your Drive folder would have to be stored there.

## Who can see what

- **Anyone** with the address can load the empty app. Scores, marks and names need a member's secret, which a device gets by joining with a code.
- **A group** sees only its own folder, marks and setlists.
- **The server** can reach only the Drive folders shared with it. Shared as a Viewer, it can't change them. To cut it off, unshare the folder.
- **You** and anyone else with access to the Google project can read shared marks and groups' codes. Private marks never reach the server.

After ten wrong codes in a minute from one address, the server stops listening to it for a while, so codes can't be guessed by trying them all.

## Before it is a paid product

- **Ask Google about Drive.** Apps that ask strangers for broad access to their Drive need a yearly security assessment. Sharing a folder with the server avoids that question today, because nobody signs in to grant anything. The only answer found on whether that holds for a public product is [from a community member](https://discuss.google.dev/t/415026), not Google. Get it in writing from Google Cloud support first.
- **Joining the manager** replaces codes with its Google login, and shared folders with its own Drive connection, which uses a narrower permission. See [the integration](05-pdf-manager.md).
- **For many groups**, raise `--max-instances`, and push news to devices instead of having them ask every 10 seconds.
