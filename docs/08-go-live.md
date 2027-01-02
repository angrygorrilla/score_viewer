# Go live

Follow this once, from top to bottom. Afterwards, changes go out by themselves, and [Every change after this](#every-change-after-this) is all you need.

You end up with two apps that share nothing. They have separate addresses, members, marks and score folders.

| | **prod** | **dev** |
| --- | --- | --- |
| For | The group | You, trying changes first |
| Follows the branch | `main` | `dev` |
| Name on screen | Score Viewer | Score Viewer (dev) |
| Backed up | Daily, kept 14 days | No |

```mermaid
flowchart LR
    Push[Change on dev] --> T1{Tests} -->|pass| C1{New version<br/>works?} -->|yes| Dev[dev app]
    Dev --> PR[Merge dev into main] --> T2{Tests} -->|pass| C2{New version<br/>works?} -->|yes| Prod[prod app]
```

If a test fails, nothing is deployed. If a new version starts but can't do its job, nobody is moved to it.

**What is automatic:** everything in Google Cloud, both deploys, the tests, backups and the check before each release. **What needs you:** signing in, sharing two Drive folders, and a few clicks on GitHub.

You need to be the owner of the Google project `band-pdf-manager` and of this repository. There is nothing to install.

## 1. Bring `main` up to date

- [ ] Open [the pull request from `dev` into `main`](https://github.com/angrygorrilla/score_viewer/pulls), wait for its tests to pass, and press **Merge pull request**.

Nothing is deployed yet, because deploying is switched off until step 4.

## 2. Set up Google Cloud

- [ ] Open [Google Cloud Shell](https://console.cloud.google.com/?cloudshell=true&project=band-pdf-manager). It is a command line in your browser, already signed in as you. Check that it is the account that owns the project.
- [ ] Get the code:

```bash
git clone https://github.com/angrygorrilla/score_viewer
cd score_viewer
```

- [ ] See what will be made, if you like. This changes nothing:

```bash
python3 deploy/deploy.py setup --dry-run
```

- [ ] Make it. If Google asks you to authorize Cloud Shell, agree:

```bash
python3 deploy/deploy.py setup
```

It takes several minutes. If it stops, put right what it says and run it again: it carries on from what is already there.

- [ ] Have Google email you if the bill grows. The amount is in the currency you are billed in, and covers the whole project, Band PDF Manager included:

```bash
python3 deploy/deploy.py budget --amount 5
```

Leave this tab open. You need it again in step 5.

## 3. Share the scores

**Skip this step if you will add scores in the app**, which then keeps them itself. Use it for scores that are already in a Google Drive folder. [Which to choose](09-drive-and-collections.md).

The end of step 2 printed two addresses. In [Google Drive](https://drive.google.com), share a folder with each, as an **Editor**, or as a **Viewer** if scores won't be sorted in the app. Turn off **Notify people**, since nobody reads mail there.

- [ ] A small folder with a few PDFs to try things on, with `reader-api-dev@band-pdf-manager.iam.gserviceaccount.com`
- [ ] The group's folder of scores, with `reader-api@band-pdf-manager.iam.gserviceaccount.com`

Everyone in the group can open every PDF in the folder, and in the folders inside it. Folders whose names start with `_` or `.` are left out.

## 4. Switch on deploying

- [ ] On GitHub, open [Settings, Secrets and variables, Actions, Variables](https://github.com/angrygorrilla/score_viewer/settings/variables/actions). Press **New repository variable**. Name it `DEPLOY`, with the value `on`.

There is no password or key to copy. Google trusts GitHub for these two branches of this repository only, and each branch can only change its own app.

## 5. Deploy dev, and try it

- [ ] Open [Actions, Test and deploy](https://github.com/angrygorrilla/score_viewer/actions/workflows/test.yml). Press **Run workflow**, choose the branch **dev**, and press the green button.
- [ ] When everything has a green tick, go back to Cloud Shell:

```bash
python3 deploy/deploy.py status
```

It should say that dev is **working**, and give its address.

- [ ] Make a group to test with, using the link to the small folder. Leave out `--folder` and its link if the app is to keep the scores:

```bash
python3 deploy/deploy.py group --app dev --name "Test group" --folder "https://drive.google.com/drive/folders/..."
```

It says how many scores it found, and prints an invite link, a group code and a leader code.

- [ ] Open the invite link on two devices, mark a score on one, and share the mark. It should appear on the other within about 15 seconds.
- [ ] Go through [the tablet checklist](06-tablet-checklist.md) on a real Android tablet and a real iPad. Now that there is https, that includes opening the app in airplane mode.

## 6. Deploy prod

- [ ] In [Actions, Test and deploy](https://github.com/angrygorrilla/score_viewer/actions/workflows/test.yml), press **Run workflow** again. This time leave the branch as **main**.
- [ ] Run `python3 deploy/deploy.py status` again. Both apps should be working.
- [ ] **Settle on the address now.** The one it prints, ending in `run.app`, is permanent and fine to keep. If the address changes later, everyone has to join again, and their private marks don't move. Your own domain is possible, but Google's simple way of adding one is a preview that [it doesn't recommend for live services](https://docs.cloud.google.com/run/docs/mapping-custom-domains), and the other ways cost more or add parts.

## 7. Bring in the group

- [ ] Make the real group, again without `--folder` if the app is to keep the scores:

```bash
python3 deploy/deploy.py group --app prod --name "Our band" --folder "https://drive.google.com/drive/folders/..."
```

- [ ] Open the app and join with the **leader code** yourself. If the app keeps the scores, press **Add scores**. Keep it private: it lets someone remove anyone's shared marks.
- [ ] Send everyone else the invite link, the group code, and this:

> Open the link in Chrome on Android, or Safari on an iPad. On an iPad, first use Share, then Add to Home Screen, open the app from there, and type the group code. Before a gig, press Download so that the scores open without a connection.

An app on an iPad's Home Screen may not share what Safari has stored. That is why it goes there before joining.

## 8. Protect `main`

From now on, `main` is what the group plays from. This makes GitHub refuse any change to it that hasn't come through a pull request and passed every test.

- [ ] Download [main-branch-rules.json](https://github.com/angrygorrilla/score_viewer/blob/main/deploy/main-branch-rules.json), with the download button above the file.
- [ ] Open [Settings, Rules, Rulesets](https://github.com/angrygorrilla/score_viewer/settings/rules). Press **New ruleset**, then **Import a ruleset**, choose the file, and press **Create**.

You are live.

## Every change after this

1. Put the change on `dev`. About five minutes later, if its tests pass, it is on the dev app.
2. Try it there.
3. [Open a pull request from `dev` into `main`](https://github.com/angrygorrilla/score_viewer/compare/main...dev) and merge it. That puts it on the prod app.

Use **Create a merge commit**, not squash, or the two branches drift apart. Don't delete `dev` when GitHub offers to. Avoid releasing just before a rehearsal or a gig.

Devices pick up the new version the next time the app is opened or reloaded with a connection.

## If a release goes wrong

- [ ] Put everyone back on the version before, in [Cloud Shell](https://console.cloud.google.com/?cloudshell=true&project=band-pdf-manager):

```bash
cd score_viewer && git pull
python3 deploy/deploy.py undo --app prod
```

- [ ] Then fix it on `dev` and release as usual. The next release moves everyone forward again.

Undoing changes the app, not anyone's marks.

## When something doesn't work

| What you see | What to do |
| --- | --- |
| `setup` says permission denied | Cloud Shell is signed in as someone else. `gcloud auth list` shows who. It has to be the project's owner |
| `setup` says billing is needed | [Link a billing account](https://console.cloud.google.com/billing/linkedaccount?project=band-pdf-manager) to the project |
| The **deploy** job is skipped | `DEPLOY` isn't `on` (step 4), or a test failed |
| The deploy job can't sign in to Google | Permissions can take a few minutes to count after `setup`. Wait, then press **Re-run failed jobs** |
| "The new version doesn't work" | Everyone is still on the old version. The message gives the command that shows the server's log |
| "Share the folder with ..." | The folder isn't shared with that app's address, or the link is to a different folder (step 3) |
| The app's store of scores isn't working | Run `python3 deploy/deploy.py setup` again. It makes what a newer version needs |
| The app says Google Drive can't be read | Scores already on a device still open. Check that the folder is still shared |

[Hosting](07-hosting.md) covers costs, restoring a backup, replacing codes, and who can see what.
