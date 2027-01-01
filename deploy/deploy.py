"""Puts Score Viewer on Google Cloud Run, beside Band PDF Manager in the same project. docs/07-hosting.md explains it.

Run from the repository root, with the Google Cloud CLI signed in as the project's owner (gcloud auth login):

    python deploy/deploy.py setup          once: the service account, database and its backups, and the admin key
    python deploy/deploy.py deploy         each release: builds the image and deploys it. Needs Docker running
    python deploy/deploy.py group --name "Our band" --folder "https://drive.google.com/drive/folders/..."
                                           makes a group, and prints its invite link and codes
    python deploy/deploy.py groups         lists the groups
    python deploy/deploy.py new-codes --group ID      replaces a group's codes, if they have got out
    python deploy/deploy.py folder --group ID --folder "https://..."      moves a group to another folder
    python deploy/deploy.py setup-ci       once, after the first deploy: lets GitHub deploy main

Every step can be run again safely. --dry-run prints the commands for the first two and the last, and runs nothing.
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
APIS = ["run", "artifactregistry", "firestore", "secretmanager", "drive", "iam", "iamcredentials", "cloudresourcemanager"]
REPOSITORY = "angrygorrilla/score_viewer"
DATABASE = "reader"  # not Band PDF Manager's database: this server can't open that one


class Config:
    def __init__(self, project, region, database=DATABASE):
        self.project, self.region, self.database = project, region, database
        self.service = "scores"
        self.images = "reader"
        self.admin_key = "reader-admin-key"
        self.account = f"reader-api@{project}.iam.gserviceaccount.com"
        self.deployer = f"reader-deployer@{project}.iam.gserviceaccount.com"
        self.pool, self.provider = "github", "score-viewer"  # the pool is shared with Band PDF Manager

    def image(self, tag):
        return f"{self.region}-docker.pkg.dev/{self.project}/{self.images}/scores:{tag}"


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
    r.run(["gcloud", "services", "enable", *[f"{a}.googleapis.com" for a in APIS], *p])
    make_account(c, r, c.account, "Score Viewer server")

    if not r.exists(["gcloud", "firestore", "databases", "describe", f"--database={c.database}", *p]):
        r.run(["gcloud", "firestore", "databases", "create", f"--database={c.database}", f"--location={c.region}",
               "--type=firestore-native", "--delete-protection", *p])
    # asked about separately, because a database restored from a backup has no backups of its own yet
    if not r.run(["gcloud", "firestore", "backups", "schedules", "list", f"--database={c.database}", "--format=value(name)", *p], capture=True):
        r.run(["gcloud", "firestore", "backups", "schedules", "create", f"--database={c.database}",
               "--recurrence=daily", "--retention=14d", *p])
    # nothing searches inside these, and an index of every pen stroke would cost more than the strokes
    for collection, field in (("marks", "mark"), ("setlists", "items")):
        r.run(["gcloud", "firestore", "indexes", "fields", "update", field, f"--collection-group={collection}",
               f"--database={c.database}", "--disable-indexes", "--async", *p])
    # only this database: the project's others hold Band PDF Manager's data
    only_ours = in_file({"title": "score-viewer-database", "expression": f'resource.name == "projects/{c.project}/databases/{c.database}"'})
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

    if not r.exists(["gcloud", "artifacts", "repositories", "describe", c.images, f"--location={c.region}", *p]):
        r.run(["gcloud", "artifacts", "repositories", "create", c.images, "--repository-format=docker", f"--location={c.region}", *p])
    keep = in_file([{"name": "keep-newest-2", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 2}},
                    {"name": "delete-the-rest", "action": {"type": "Delete"}, "condition": {"tagState": "any"}}])
    try:
        r.run(["gcloud", "artifacts", "repositories", "set-cleanup-policies", c.images, f"--location={c.region}",
               f"--policy={keep}", "--no-dry-run", *p])
    finally:
        os.remove(keep)
    print(f"\nDone. Share the group's Google Drive folder, as a Viewer, with:\n  {c.account}\nThen: python deploy/deploy.py deploy")


def address(c, r):
    return r.run(["gcloud", "run", "services", "describe", c.service, f"--region={c.region}", "--project", c.project,
                  "--format=value(status.url)"], capture=True)


def deploy(c, r):
    tag = r.run(["git", "rev-parse", "--short", "HEAD"], capture=True) or "COMMIT"
    image = c.image(tag)
    r.run(["gcloud", "auth", "configure-docker", f"{c.region}-docker.pkg.dev", "--quiet"])
    r.run(["docker", "build", "--platform=linux/amd64", "-t", image, "."])
    r.run(["docker", "push", image])
    settings = {"READER_PROJECT": c.project, "READER_DATABASE": c.database, "READER_ACCOUNT": c.account}
    r.run(["gcloud", "run", "deploy", c.service, f"--image={image}", f"--region={c.region}", f"--service-account={c.account}",
           "--allow-unauthenticated",  # anyone can load the app; the server asks for a member's secret itself
           "--cpu=1", "--memory=512Mi", "--concurrency=16", "--min-instances=0", "--max-instances=2", "--timeout=600", "--cpu-boost",
           "--set-env-vars=" + ",".join(f"{k}={v}" for k, v in settings.items()),
           f"--set-secrets=READER_ADMIN_KEY={c.admin_key}:latest", "--quiet", "--project", c.project])
    url = address(c, r)
    print(f"\nDeployed: {url or 'https://...'}")


#ask the server's admin API, with the key that only the project's owner can read
def ask(c, r, path="", body=None):
    url = address(c, r)
    if not url:
        sys.exit("It isn't deployed yet: python deploy/deploy.py deploy")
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


def setup_ci(c, r):
    """GitHub signs in as the deployer without a stored key, and only for this repository's main branch."""
    p = ["--project", c.project]
    number = r.run(["gcloud", "projects", "describe", c.project, "--format=value(projectNumber)"], capture=True) or "PROJECT-NUMBER"
    make_account(c, r, c.deployer, "Score Viewer deployer (GitHub Actions)")
    member = ["--member", f"serviceAccount:{c.deployer}", "--format=none"]
    # only on what this app is made of, since the project has another app in it
    r.run(["gcloud", "run", "services", "add-iam-policy-binding", c.service, f"--region={c.region}", *member, "--role", "roles/run.admin", *p])
    r.run(["gcloud", "artifacts", "repositories", "add-iam-policy-binding", c.images, f"--location={c.region}", *member,
           "--role", "roles/artifactregistry.writer", *p])
    r.run(["gcloud", "iam", "service-accounts", "add-iam-policy-binding", c.account, *member, "--role", "roles/iam.serviceAccountUser", *p])
    r.run(["gcloud", "projects", "add-iam-policy-binding", c.project, *member, "--role", "roles/serviceusage.serviceUsageConsumer", "--condition=None"])

    where = ["--location=global", *p]
    if not r.exists(["gcloud", "iam", "workload-identity-pools", "describe", c.pool, *where]):
        r.run(["gcloud", "iam", "workload-identity-pools", "create", c.pool, "--display-name=GitHub Actions", *where])
    trust = in_file({"--attribute-mapping": "google.subject=assertion.sub,attribute.repository=assertion.repository",
                     "--attribute-condition": f"assertion.repository == '{REPOSITORY}' && assertion.ref == 'refs/heads/main'"})
    try:
        there = r.exists(["gcloud", "iam", "workload-identity-pools", "providers", "describe", c.provider,
                          f"--workload-identity-pool={c.pool}", *where])
        r.run(["gcloud", "iam", "workload-identity-pools", "providers", "update-oidc" if there else "create-oidc", c.provider,
               f"--workload-identity-pool={c.pool}", "--issuer-uri=https://token.actions.githubusercontent.com", f"--flags-file={trust}", *where])
    finally:
        os.remove(trust)
    pool = f"projects/{number}/locations/global/workloadIdentityPools/{c.pool}"
    r.run(["gcloud", "iam", "service-accounts", "add-iam-policy-binding", c.deployer, "--format=none",
           "--member", f"principalSet://iam.googleapis.com/{pool}/attribute.repository/{REPOSITORY}", "--role", "roles/iam.workloadIdentityUser", *p])
    print(f"\nOn GitHub, in Settings > Secrets and variables > Actions > Variables, add:\n"
          f"  DEPLOY_PROVIDER   {pool}/providers/{c.provider}\n  DEPLOY_ACCOUNT    {c.deployer}\n"
          "From then on, whatever is merged into main is deployed once its tests pass.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("what", choices=["setup", "deploy", "group", "groups", "new-codes", "folder", "setup-ci"])
    parser.add_argument("--project", default="band-pdf-manager")
    parser.add_argument("--region", default="us-east1")
    parser.add_argument("--name", help="the new group's name")
    parser.add_argument("--folder", help="the link to its Google Drive folder")
    parser.add_argument("--group", help="a group's ID, from `groups`")
    parser.add_argument("--database", default=DATABASE, help="only after restoring a backup, which makes a new database")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    c, r = Config(args.project, args.region, args.database), Runner(args.dry_run)
    need = {"group": ("name", "folder"), "new-codes": ("group",), "folder": ("group", "folder")}.get(args.what, ())
    missing = [f"--{n}" for n in need if not getattr(args, n)]
    if missing:
        parser.error(f"{args.what} needs {' and '.join(missing)}")
    if args.what in ("setup", "deploy", "setup-ci"):
        {"setup": setup, "deploy": deploy, "setup-ci": setup_ci}[args.what](c, r)
    elif args.dry_run:
        parser.error("--dry-run is only for setup, deploy and setup-ci")
    elif args.what == "groups":
        url, found = ask(c, r)
        for g in found["groups"]:
            show(url, g)
        print("" if found["groups"] else "There are no groups yet.")
    elif args.what == "group":
        show(*ask(c, r, body={"name": args.name, "folder": args.folder}))
    elif args.what == "new-codes":
        show(*ask(c, r, f"/{args.group}", {"new_codes": True}))
        print("\nThe old codes no longer work. Everyone who has joined stays in.")
    else:
        show(*ask(c, r, f"/{args.group}", {"folder": args.folder}))
    return r


if __name__ == "__main__":
    main()
