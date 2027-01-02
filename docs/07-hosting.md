# Hosting

Score Viewer runs on Google Cloud Run, in the same Google project as Band PDF Manager. Scores stay in a Google Drive folder. For one small group it should cost well under $1 a month.

```mermaid
flowchart LR
    Tablets[Tablets, phones<br/>and laptops] <-->|https| Run["Cloud Run: scores<br/>the app and its API"]
    Run <-->|members, shared marks,<br/>group setlists| DB[("Firestore: reader<br/>backed up daily")]
    Run -->|reads PDFs| Drive[Google Drive folder,<br/>shared with the server]
    Owner[You] -->|deploy.py| Run
```

**Status:** the container and the Firestore storage are tested on every change, the latter on Google's emulator. Google Drive has been tested only with a stand-in, and nothing has been deployed to a real Google project yet.

## Set it up

You need [Python](https://www.python.org/downloads/), [Docker](https://www.docker.com/products/docker-desktop/), and the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) signed in as the project's owner (`gcloud auth login`). The project needs billing turned on, which Band PDF Manager's already has if it is live.

Run these in this repository's folder.

**1. Make what the app needs.** Once only:

```powershell
python deploy/deploy.py setup
```

Add `--dry-run` first to see every command without running any. It makes a service account, a database with daily backups, a private key for making groups, and a place for the app's image. It can't open or change Band PDF Manager's database.

**2. Share the scores.** In Google Drive, share the folder of PDFs with the address that step 1 printed, `reader-api@band-pdf-manager.iam.gserviceaccount.com`, as a **Viewer**. Share only the folder the group needs: everyone in the group can open every PDF in it, and in the folders inside it. Folders whose names start with `_` or `.` are left out.

**3. Deploy the app.** Start Docker, then:

```powershell
python deploy/deploy.py deploy
```

**4. Make your group:**

```powershell
python deploy/deploy.py group --name "Our band" --folder "https://drive.google.com/drive/folders/..."
```

It says how many scores it found, and prints an invite link, a group code and a leader code. Join with the leader code yourself, and send the link to everyone else.

**On an iPad**, open the link in Safari, add it to the Home Screen, then open it from there *before* joining, and type the group code. An app on the Home Screen may not share what Safari has stored, private marks included.

## Look after it

| To | Run |
| --- | --- |
| See every group, with its codes | `python deploy/deploy.py groups` |
| Replace codes that have got out | `python deploy/deploy.py new-codes --group ID` |
| Move a group to another Drive folder | `python deploy/deploy.py folder --group ID --folder "https://..."` |
| Put out a new version | `python deploy/deploy.py deploy` |
| Read the server's log | `gcloud run services logs read scores --region=us-east1 --project band-pdf-manager` |

New codes stop new people joining. They don't put out anyone who has already joined.

New and changed PDFs appear within a minute or two. If Google Drive can't be read, the app says so and every tablet keeps the scores it has.

**Let GitHub deploy.** After the first deploy, `python deploy/deploy.py setup-ci` prints two settings to add on GitHub. From then on, whatever is merged into `main` goes live once its tests pass. No key is stored on GitHub, and only this repository's `main` branch is trusted.

### Restore a backup

Backups are daily and kept for 14 days. Google restores one into a new database, so the app is then pointed at that:

```powershell
gcloud firestore backups list --project band-pdf-manager
gcloud firestore databases restore --source-backup=BACKUP_NAME --destination-database=reader-2 --project band-pdf-manager
python deploy/deploy.py setup --database reader-2
python deploy/deploy.py deploy --database reader-2
```

Then change `DATABASE` in `deploy/deploy.py` to match, or the next deploy goes back to the old one. Try this once before anyone relies on it.

Private marks are only on each player's device, so no backup holds them.

## Choose the address first

A browser keeps what it stores under the web address. If the address changes later, everyone has to join again, and **private marks don't move**. Decide whether you want your own domain before the group starts using it. Cloud Run's own address, ending in `run.app`, is fine to keep.

## What it costs

Prices are Google's published ones, checked in January 2027. The use is an estimate: ten devices, a three-hour rehearsal each week, each checking for news every 10 seconds.

| | Price | Ten devices for a month |
| --- | --- | --- |
| [Cloud Run](https://cloud.google.com/run/pricing) | Free up to 2 million requests and 180,000 processor-seconds a month | About 46,000 requests: free |
| [Firestore](https://cloud.google.com/firestore/pricing) | $0.03 per 100,000 reads and $0.09 per 100,000 writes | A few cents |
| Sending PDFs | 1 GiB a month free in North America, then charged by the GiB | Scores are kept on each tablet, so mostly the first month |

- Cloud Run's free amount is shared with everything else on the same billing account, Band PDF Manager included.
- At most two copies of the server run at once, which limits what a mistake or an attack could cost. For a warning as well, set a budget alert under **Billing** in the Google Cloud console.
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
- **The server** can read only the Drive folders shared with it, and change none of them. To cut it off, unshare the folder.
- **You** and anyone else with access to the Google project can read shared marks and groups' codes. Private marks never reach the server.

After ten wrong codes in a minute from one address, the server stops listening to it for a while, so codes can't be guessed by trying them all.

## Before it is a paid product

- **Ask Google about Drive.** Apps that ask strangers for broad access to their Drive need a yearly security assessment. Sharing a folder with the server avoids that question today, because nobody signs in to grant anything. The only answer found on whether that holds for a public product is [from a community member](https://discuss.google.dev/t/415026), not Google. Get it in writing from Google Cloud support first.
- **Joining the manager** replaces codes with its Google login, and shared folders with its own Drive connection, which uses a narrower permission. See [the integration](05-pdf-manager.md).
- **For many groups**, raise `--max-instances`, and push news to devices instead of having them ask every 10 seconds.
