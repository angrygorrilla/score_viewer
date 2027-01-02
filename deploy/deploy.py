"""Puts Score Viewer on Google Cloud Run, beside Band PDF Manager in the same project. docs/08-go-live.md is the guide.

There are two apps, which share nothing: `prod`, which the group uses, and `dev`, for trying changes first. GitHub
deploys them when their branches change (main to prod, dev to dev), so mostly this is run once, in Google Cloud Shell:

    python3 deploy/deploy.py setup             makes everything both apps need. Safe to run again
    python3 deploy/deploy.py budget --amount 5     emails you if the project's bill gets near that much in a month
    python3 deploy/deploy.py status            each app's address, and whether it works

    python3 deploy/deploy.py group --app prod --name "Our band"
                                               makes a group, and prints its invite link and codes. The app keeps its
                                               scores. Add --folder "https://drive.google.com/drive/folders/..." to have
                                               them in a Google Drive folder instead
    python3 deploy/deploy.py groups --app prod       lists the groups
    python3 deploy/deploy.py new-codes --app prod --group ID      replaces a group's codes, if they have got out
    python3 deploy/deploy.py folder --app prod --group ID --folder "https://..."      moves a group to another folder
    python3 deploy/deploy.py try-drive --app dev --group ID       checks that Google lets the app sort a group's folder
    python3 deploy/deploy.py leave-drive --app prod --group ID    brings a group's scores out of Google Drive into the
                                               app's own storage, marks and all. The files in Drive are left alone

    python3 deploy/deploy.py undo --app prod         goes back to the version before this one
    python3 deploy/deploy.py deploy --app dev        what GitHub runs: builds, checks, then switches over. Needs Docker

--dry-run prints the commands for setup, budget and deploy, and runs nothing.
"""
import argparse
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
APIS = ["run", "artifactregistry", "firestore", "secretmanager", "drive", "iam", "iamcredentials", "sts",
        "cloudresourcemanager", "billingbudgets", "storage"]
REPOSITORY = "angrygorrilla/score_viewer"
BRANCHES = {"prod": "main", "dev": "dev"}
DATABASES = {"prod": "reader", "dev": "reader-dev"}  # not Band PDF Manager's database: these servers can't open that one
PROJECT, PROJECT_NUMBER = "band-pdf-manager", "83048484387"  # the number is also in .github/workflows/test.yml
PLACEHOLDER = "us-docker.pkg.dev/cloudrun/container/hello"  # Google's own, until the first deploy


class Config:
    """One app. Each has its own accounts, database, key and images, so nothing that goes wrong in dev reaches prod."""

    def __init__(self, app, project=PROJECT, region="us-east1", database=None):
        self.app, self.project, self.region = app, project, region
        end = "" if app == "prod" else f"-{app}"
        self.label = "" if app == "prod" else app
        self.service = f"score-viewer{end}"
        self.database = database or DATABASES[app]
        self.images = f"reader{end}"
        self.bucket = f"{project}-reader{end}-scores"  # for scores the app keeps itself. Names are shared by all of Google
        self.admin_key = f"reader-admin-key{end}"
        self.account = f"reader-api{end}@{project}.iam.gserviceaccount.com"
        self.deployer = f"reader-deployer{end}@{project}.iam.gserviceaccount.com"
        # a pool of its own, because whoever is let into a pool by any of its rules counts as being in it
        self.pool = f"score-viewer{end}"
        self.branch = BRANCHES[app]

    def image(self, tag):
        return f"{self.region}-docker.pkg.dev/{self.project}/{self.images}/app:{tag}"


class Runner:
    """Runs commands, or with dry_run only prints them."""

    def __init__(self, dry_run=False):
        self.dry_run, self.commands = dry_run, []

    @staticmethod
    def _real(args):
        # gcloud is a .cmd file on Windows, which is found only by its full path
        found = os.environ.get("GCLOUD") if args[0] == "gcloud" else None
        found = found or shutil.which(args[0] + ".cmd") or shutil.which(args[0])
        usual = os.path.expandvars(r"%LOCALAPPDATA%\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd")
        if not found and args[0] == "gcloud" and os.path.exists(usual):
            found = usual
        if not found:
            sys.exit(f"{args[0]} isn't installed, or isn't on the PATH.")
        return [found, *args[1:]]

    def run(self, args, stdin=None, capture=False):
        self.commands.append(args)
        print(("[dry run] " if self.dry_run else "> ") + " ".join(f'"{a}"' if " " in a else a for a in args), flush=True)
        if self.dry_run:
            return ""
        done = subprocess.run(self._real(args), input=stdin, cwd=ROOT, stdout=subprocess.PIPE if capture else None)
        if done.returncode:
            sys.exit(f"That command failed, so this stopped there. Once it is put right, run the same step again: {' '.join(sys.argv[1:2])}")
        return done.stdout.decode().strip() if capture else ""

    #whether something is there already. In a dry run nothing is, so that everything is shown
    def exists(self, args):
        return not self.dry_run and subprocess.run(self._real(args), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0


#gcloud.cmd goes through cmd.exe, which would split arguments at characters like & and |. So those go in a file
def in_file(data):
    handle, path = tempfile.mkstemp(suffix=".json")
    with os.fdopen(handle, "w", encoding="utf-8") as f:
        json.dump(data, f)
    return path


def make_account(c, r, email, title):
    if not r.exists(["gcloud", "iam", "service-accounts", "describe", email, "--project", c.project]):
        r.run(["gcloud", "iam", "service-accounts", "create", email.split("@")[0], "--display-name", title, "--project", c.project])
        if not r.dry_run:
            time.sleep(10)  # Google takes a moment to know a new account everywhere


def setup(c, r):
    p = ["--project", c.project]
    print(f"\n--- {c.app}: the server's account, database and key")
    make_account(c, r, c.account, f"Score Viewer server ({c.app})")
    if not r.exists(["gcloud", "firestore", "databases", "describe", f"--database={c.database}", *p]):
        r.run(["gcloud", "firestore", "databases", "create", f"--database={c.database}", f"--location={c.region}",
               "--type=firestore-native", "--delete-protection", *p])
    # asked about separately, because a database restored from a backup has no backups of its own yet
    if c.app == "prod" and not r.run(["gcloud", "firestore", "backups", "schedules", "list", f"--database={c.database}",
                                      "--format=value(name)", *p], capture=True):
        r.run(["gcloud", "firestore", "backups", "schedules", "create", f"--database={c.database}",
               "--recurrence=daily", "--retention=14d", *p])
    # nothing searches inside these, and an index of every pen stroke would cost more than the strokes
    for collection, field in (("marks", "mark"), ("setlists", "items")):
        r.run(["gcloud", "firestore", "indexes", "fields", "update", field, f"--collection-group={collection}",
               f"--database={c.database}", "--disable-indexes", "--async", *p])
    # only this database: the project's others hold Band PDF Manager's data, and the other app's
    only_ours = in_file({"title": c.database, "expression": f'resource.name == "projects/{c.project}/databases/{c.database}"'})
    try:
        r.run(["gcloud", "projects", "add-iam-policy-binding", c.project, "--member", f"serviceAccount:{c.account}",
               "--role", "roles/datastore.user", f"--condition-from-file={only_ours}", "--format=none"])
    finally:
        os.remove(only_ours)

    if not r.exists(["gcloud", "secrets", "describe", c.admin_key, *p]):
        r.run(["gcloud", "secrets", "create", c.admin_key, "--replication-policy=user-managed", f"--locations={c.region}",
               "--data-file=-", *p], stdin=secrets.token_urlsafe(32).encode())
    r.run(["gcloud", "secrets", "add-iam-policy-binding", c.admin_key, "--member", f"serviceAccount:{c.account}",
           "--role", "roles/secretmanager.secretAccessor", "--format=none", *p])

    print(f"\n--- {c.app}: a place for scores")
    bucket = f"gs://{c.bucket}"
    if not r.exists(["gcloud", "storage", "buckets", "describe", bucket, *p]):
        r.run(["gcloud", "storage", "buckets", "create", bucket, f"--location={c.region}", "--uniform-bucket-level-access",
               "--public-access-prevention", *p])
    # pieces of scores that were never finished. Anything deleted can be had back for 30 days
    tidy = in_file({"rule": [{"action": {"type": "Delete"}, "condition": {"age": 2, "matchesPrefix": ["uploads/"]}}]})
    try:
        r.run(["gcloud", "storage", "buckets", "update", bucket, f"--lifecycle-file={tidy}", "--soft-delete-duration=30d", *p])
    finally:
        os.remove(tidy)
    r.run(["gcloud", "storage", "buckets", "add-iam-policy-binding", bucket, "--member", f"serviceAccount:{c.account}",
           "--role", "roles/storage.objectUser", "--format=none", *p])

    print(f"\n--- {c.app}: a place for the app, and for its versions")
    if not r.exists(["gcloud", "artifacts", "repositories", "describe", c.images, f"--location={c.region}", *p]):
        r.run(["gcloud", "artifacts", "repositories", "create", c.images, "--repository-format=docker", f"--location={c.region}", *p])
    keep = in_file([{"name": "keep-newest-10", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 10}},
                    {"name": "delete-the-rest", "action": {"type": "Delete"}, "condition": {"tagState": "any"}}])
    try:
        r.run(["gcloud", "artifacts", "repositories", "set-cleanup-policies", c.images, f"--location={c.region}",
               f"--policy={keep}", "--no-dry-run", *p])
    finally:
        os.remove(keep)
    # made with a page of Google's, so that its address is known and GitHub can be let in to this app alone
    if not r.exists(["gcloud", "run", "services", "describe", c.service, f"--region={c.region}", *p]):
        r.run(["gcloud", "run", "deploy", c.service, f"--image={PLACEHOLDER}", f"--region={c.region}", f"--service-account={c.account}",
               "--allow-unauthenticated",  # anyone can load the app; the server asks for a member's secret itself
               "--max-instances=2", "--quiet", *p])

    print(f"\n--- {c.app}: lets GitHub deploy the {c.branch} branch")
    let_github_in(c, r)


def let_github_in(c, r):
    """GitHub signs in as the deployer without a stored key, and only for this repository and this app's branch."""
    p = ["--project", c.project]
    number = r.run(["gcloud", "projects", "describe", c.project, "--format=value(projectNumber)"], capture=True) or PROJECT_NUMBER
    if number != PROJECT_NUMBER:
        print(f"!! Change {PROJECT_NUMBER} to {number}, and {PROJECT} to {c.project}, in .github/workflows/test.yml and deploy/deploy.py.")
    make_account(c, r, c.deployer, f"Score Viewer deployer ({c.app})")
    member = ["--member", f"serviceAccount:{c.deployer}", "--format=none"]
    # only on what this app is made of, since the project has others in it. It can't change who may open the app
    r.run(["gcloud", "run", "services", "add-iam-policy-binding", c.service, f"--region={c.region}", *member, "--role", "roles/run.developer", *p])
    r.run(["gcloud", "artifacts", "repositories", "add-iam-policy-binding", c.images, f"--location={c.region}", *member,
           "--role", "roles/artifactregistry.writer", *p])
    r.run(["gcloud", "iam", "service-accounts", "add-iam-policy-binding", c.account, *member, "--role", "roles/iam.serviceAccountUser", *p])
    r.run(["gcloud", "projects", "add-iam-policy-binding", c.project, *member, "--role", "roles/serviceusage.serviceUsageConsumer", "--condition=None"])

    where = ["--location=global", *p]
    if not r.exists(["gcloud", "iam", "workload-identity-pools", "describe", c.pool, *where]):
        r.run(["gcloud", "iam", "workload-identity-pools", "create", c.pool, f"--display-name=Score Viewer {c.app}", *where])
    trust = in_file({"--attribute-mapping": "google.subject=assertion.sub,attribute.repository=assertion.repository",
                     "--attribute-condition": f"assertion.repository == '{REPOSITORY}' && assertion.ref == 'refs/heads/{c.branch}'"})
    try:
        there = r.exists(["gcloud", "iam", "workload-identity-pools", "providers", "describe", "github",
                          f"--workload-identity-pool={c.pool}", *where])
        r.run(["gcloud", "iam", "workload-identity-pools", "providers", "update-oidc" if there else "create-oidc", "github",
               f"--workload-identity-pool={c.pool}", "--issuer-uri=https://token.actions.githubusercontent.com", f"--flags-file={trust}", *where])
    finally:
        os.remove(trust)
    r.run(["gcloud", "iam", "service-accounts", "add-iam-policy-binding", c.deployer, "--format=none", "--role", "roles/iam.workloadIdentityUser",
           "--member", f"principalSet://iam.googleapis.com/projects/{number}/locations/global/workloadIdentityPools/{c.pool}"
                       f"/attribute.repository/{REPOSITORY}", *p])


def budget(project, r, amount):
    account = r.run(["gcloud", "billing", "projects", "describe", project, "--format=value(billingAccountName)"], capture=True)
    if not account and not r.dry_run:
        sys.exit("Billing isn't turned on for this project: https://console.cloud.google.com/billing/linkedaccount?project=" + project)
    account, title = account.split("/")[-1] or "BILLING-ACCOUNT", f"{project} monthly"
    there = r.run(["gcloud", "billing", "budgets", "list", f"--billing-account={account}", f"--filter=displayName='{title}'",
                   "--format=value(name)", "--billing-project", project], capture=True)
    what = ["update", there.splitlines()[0]] if there else ["create", f"--display-name={title}", f"--filter-projects=projects/{project}",
                                                            "--threshold-rule=percent=0.5", "--threshold-rule=percent=1.0"]
    r.run(["gcloud", "billing", "budgets", *what, f"--billing-account={account}", f"--budget-amount={amount}", "--billing-project", project])
    print(f"\nGoogle will email you when {project} has cost half of {amount}, and all of it, in a month. It doesn't stop anything.")


#the running service, as Google describes it
def service(c, r):
    text = r.run(["gcloud", "run", "services", "describe", c.service, f"--region={c.region}", "--project", c.project, "--format=json"], capture=True)
    return json.loads(text) if text else {"status": {}}


def fetch(url, token=None):
    request = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"} if token else {})
    try:
        with urllib.request.urlopen(request, timeout=60) as answer:
            return answer.status, answer.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        return error.code, ""
    except OSError as error:
        return 0, str(error)


#what is wrong with the app at an address, or None. A made-up member is looked for in the database, so if that can't be
#reached the answer is an error instead of "no such member"
def trouble(url):
    if "<title>Score Viewer" not in fetch(url + "/")[1]:
        return "the app isn't there"
    if fetch(url + "/api/hello")[0] != 200:
        return "the server doesn't answer"
    status = fetch(url + "/api/sync?marks=0&tag=", "nobody")[0]
    return None if status == 401 else f"the server can't read its database (it answered {status})"


def address(c, r):
    return r.run(["gcloud", "run", "services", "describe", c.service, f"--region={c.region}", "--project", c.project,
                  "--format=value(status.url)"], capture=True)


def deploy(c, r):
    """The new version is started beside the old one and checked at an address of its own. Only then is everyone moved to it."""
    tag = r.run(["git", "rev-parse", "--short=12", "HEAD"], capture=True) or "COMMIT"
    image = c.image(tag)
    r.run(["gcloud", "auth", "configure-docker", f"{c.region}-docker.pkg.dev", "--quiet"])
    r.run(["docker", "build", "--platform=linux/amd64", "-t", image, "."])
    r.run(["docker", "push", image])
    settings = {"READER_PROJECT": c.project, "READER_DATABASE": c.database, "READER_ACCOUNT": c.account,
                "READER_BUCKET": c.bucket, "READER_LABEL": c.label}
    r.run(["gcloud", "run", "deploy", c.service, f"--image={image}", f"--region={c.region}", f"--service-account={c.account}",
           "--cpu=1", "--memory=512Mi", "--concurrency=16", "--min-instances=0", "--max-instances=2", "--timeout=600", "--cpu-boost",
           "--set-env-vars=" + ",".join(f"{k}={v}" for k, v in settings.items()),
           f"--set-secrets=READER_ADMIN_KEY={c.admin_key}:latest", "--no-traffic", "--tag=next", "--quiet", "--project", c.project])
    status = service(c, r)["status"]
    if not r.dry_run:
        new = next(t["url"] for t in status["traffic"] if t.get("tag") == "next")
        for wait in (0, 5, 15, 30):  # permissions given a moment ago can take a little while to count
            time.sleep(wait)
            problem = trouble(new)
            if not problem:
                break
        else:
            sys.exit(f"The new version doesn't work: {problem}. Everyone is still on the old one.\n"
                     f"Its log: gcloud run services logs read {c.service} --region={c.region} --project {c.project}")
    r.run(["gcloud", "run", "services", "update-traffic", c.service, "--to-latest", f"--region={c.region}", "--project", c.project, "--quiet"])
    url = status.get("url", "https://...")
    print(f"\nDeployed {c.app}: {url}")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write(f"url={url}\n")


#versions that were this app and did start, newest first: (name, image)
def versions(c, r):
    found = json.loads(r.run(["gcloud", "run", "revisions", "list", f"--service={c.service}", f"--region={c.region}",
                              "--project", c.project, "--format=json"], capture=True) or "[]")
    found.sort(key=lambda v: v["metadata"]["creationTimestamp"], reverse=True)
    return [(v["metadata"]["name"], v["spec"]["containers"][0]["image"]) for v in found
            if any(k["type"] == "Ready" and k["status"] == "True" for k in v["status"].get("conditions", []))
            and not v["spec"]["containers"][0]["image"].startswith(PLACEHOLDER)]


def serving(status):
    return next((t["revisionName"] for t in status.get("traffic", []) if t.get("percent") == 100), None)


def undo(c, r):
    now, all_ = serving(service(c, r)["status"]), versions(c, r)
    names = [name for name, _ in all_]
    older = names[names.index(now) + 1:] if now in names else []
    if not older:
        sys.exit("There is no older version to go back to.")
    r.run(["gcloud", "run", "services", "update-traffic", c.service, f"--to-revisions={older[0]}=100", f"--region={c.region}",
           "--project", c.project, "--quiet"])
    print(f"\n{c.app} is back on {dict(all_)[older[0]].rsplit(':', 1)[-1]}. The next deploy moves it forward again, so fix the {c.branch} branch first.")


def status(c, r):
    now = service(c, r)["status"]
    image = dict(versions(c, r)).get(serving(now))
    if not image:
        return print(f"\n{c.app}   {now['url']}\n  Set up, but not deployed yet")
    print(f"\n{c.app}   {now['url']}\n  Version {image.rsplit(':', 1)[-1]}: {trouble(now['url']) or 'working'}")


#ask the server's admin API, with the key that only the project's owner can read
def ask(c, r, path="", body=None):
    url = address(c, r)
    if not url:
        sys.exit("It isn't set up yet: python3 deploy/deploy.py setup")
    key = r.run(["gcloud", "secrets", "versions", "access", "latest", f"--secret={c.admin_key}", "--project", c.project], capture=True)
    request = urllib.request.Request(f"{url}/api/admin/groups{path}", headers={"X-Admin-Key": key, "Content-Type": "application/json"},
                                     data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(request, timeout=120) as answer:
            return url, json.load(answer)
    except urllib.error.HTTPError as error:
        try:
            sys.exit(json.load(error)["description"])
        except (ValueError, KeyError):
            sys.exit(f"The server answered {error.code}. Its log: gcloud run services logs read {c.service} --region={c.region} --project {c.project}")


def show(url, g):
    print(f"\n{g['name']}" + (f": {g['scores']} scores" if "scores" in g else "") + f"\n  Invite link  {url}/#join={g['join_code']}\n"
          f"  Group code   {g['join_code']}   for everyone\n  Leader code  {g['leader_code']}   for whoever runs the group\n"
          f"  Group ID     {g['id']}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("what", choices=["setup", "budget", "status", "group", "groups", "new-codes", "folder", "try-drive", "leave-drive", "undo", "deploy"])
    parser.add_argument("--app", choices=list(BRANCHES), help="which app. setup and status do both unless told")
    parser.add_argument("--project", default=PROJECT)
    parser.add_argument("--region", default="us-east1")
    parser.add_argument("--name", help="the new group's name")
    parser.add_argument("--folder", help="the link to its Google Drive folder")
    parser.add_argument("--group", help="a group's ID, from `groups`")
    parser.add_argument("--amount", type=float, help="in the currency you are billed in")
    parser.add_argument("--database", help="only after restoring a backup, which makes a new database")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    r = Runner(args.dry_run)
    need = {"setup": (), "status": (), "budget": ("amount",), "group": ("app", "name"), "try-drive": ("app", "group"), "leave-drive": ("app", "group"), "new-codes": ("app", "group"),
            "folder": ("app", "group", "folder")}.get(args.what, ("app",))
    missing = [f"--{n}" for n in need if not getattr(args, n)]
    if missing:
        parser.error(f"{args.what} needs {' and '.join(missing)}")
    if args.database and not args.app:
        parser.error("--database needs --app")
    if args.dry_run and args.what not in ("setup", "budget", "deploy"):
        parser.error("--dry-run is only for setup, budget and deploy")
    apps = [Config(a, args.project, args.region, args.database) for a in ([args.app] if args.app else ["dev", "prod"])]
    c = apps[0]

    if args.what == "setup":
        r.run(["gcloud", "services", "enable", *[f"{a}.googleapis.com" for a in APIS], "--project", args.project])
        for c in apps:
            setup(c, r)
        print("\nAll set up. If a group's scores are in Google Drive, share that folder, as an Editor, with the app's address:")
        for c in apps:
            print(f"  {c.app:5} {c.account}")
    elif args.what == "budget":
        budget(args.project, r, f"{args.amount:g}")
    elif args.what == "status":
        for c in apps:
            status(c, r)
    elif args.what in ("deploy", "undo"):
        {"deploy": deploy, "undo": undo}[args.what](c, r)
    elif args.what == "groups":
        url, found = ask(c, r)
        for g in found["groups"]:
            show(url, g)
        print("" if found["groups"] else "There are no groups yet.")
    elif args.what == "group":
        show(*ask(c, r, body={"name": args.name, **({"folder": args.folder} if args.folder else {})}))
        if not args.folder:
            print("\nNo scores yet. Join with the leader code, then press Add scores in the app.")
    elif args.what == "try-drive":
        _, found = ask(c, r, f"/{args.group}/try-drive", {})
        for step in found["steps"]:
            print(f"  {'ok  ' if step['ok'] else 'NO  '} {step['what']}" + (f"\n       {step['why']}" if step["why"] else ""))
        if not all(step["ok"] for step in found["steps"]):
            sys.exit("\nScores in this folder can't be sorted in the app yet: " + next(s["why"] for s in found["steps"] if not s["ok"]))
        print("\nGoogle allows all of it, so scores can be sorted in the app.")
    elif args.what == "leave-drive":
        left = None
        while left != 0:
            before, left = left, ask(c, r, f"/{args.group}/leave-drive", {})[1]["left"]
            if left:
                print(f"  {left} left to copy")
            if left and left == before:
                sys.exit("It stopped getting anywhere. Try again later; what has been copied is kept.")
        print("\nThis group keeps its own scores now, with the same marks. Its files in Google Drive haven't been touched.")
    elif args.what == "new-codes":
        show(*ask(c, r, f"/{args.group}", {"new_codes": True}))
        print("\nThe old codes no longer work. Everyone who has joined stays in.")
    else:
        show(*ask(c, r, f"/{args.group}", {"folder": args.folder}))
    return r


if __name__ == "__main__":
    main()
