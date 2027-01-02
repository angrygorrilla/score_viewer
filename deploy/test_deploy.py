"""Checks what deploy.py would do, without doing any of it:  python -m unittest discover -s deploy"""
import contextlib
import io
import json
import os
import re
import sys
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import deploy


def plan(what, *more):
    with contextlib.redirect_stdout(io.StringIO()):
        return deploy.main([what, "--project", "p1", "--dry-run", *more]).commands


def find(commands, *words):
    return [c for c in commands if all(w in c for w in words)]


def read(*path):
    with open(os.path.join(HERE, "..", *path), encoding="utf-8") as f:
        return f.read()


ALL = [("setup",), ("budget", "--amount", "5"), ("deploy", "--app", "dev"), ("deploy", "--app", "prod")]


class Plans(unittest.TestCase):
    def test_everything_is_in_the_project(self):
        for c in [c for what in ALL for c in plan(*what)]:
            if c[0] == "gcloud" and c[1] not in ("auth", "projects", "billing"):
                self.assertEqual(c[c.index("--project") + 1], "p1", c)

    def test_a_server_gets_only_its_own_database_and_key(self):
        for app, end in (("prod", ""), ("dev", "-dev")):
            given = [c for c in plan("setup", "--app", app) if f"serviceAccount:reader-api{end}@p1.iam.gserviceaccount.com" in c]
            self.assertEqual([c[c.index("--role") + 1] for c in given], ["roles/datastore.user", "roles/secretmanager.secretAccessor", "roles/storage.objectUser"])
            self.assertTrue(any(a.startswith("--condition-from-file=") for a in given[0]))
            self.assertIn(f"reader-admin-key{end}", given[1])
            self.assertIn(f"gs://p1-reader{end}-scores", given[2])

    def test_the_apps_share_nothing(self):
        prod, dev = vars(deploy.Config("prod")), vars(deploy.Config("dev"))
        self.assertEqual({k for k in prod if prod[k] == dev[k]}, {"project", "region"})
        # so nothing done for dev names anything of prod's
        words = {a for c in plan("setup", "--app", "dev") + plan("deploy", "--app", "dev") for a in c}
        for theirs in ("score-viewer", "reader", "reader-admin-key", "--database=reader", "--workload-identity-pool=score-viewer"):
            self.assertNotIn(theirs, words)

    def test_github_can_change_only_these_apps(self):
        for app, end in (("prod", ""), ("dev", "-dev")):
            commands = plan("setup", "--app", app)
            given = [c for c in commands if f"serviceAccount:reader-deployer{end}@p1.iam.gserviceaccount.com" in c]
            self.assertEqual([c[c.index("--role") + 1] for c in given if c[1] == "projects"], ["roles/serviceusage.serviceUsageConsumer"])
            self.assertIn(f"/workloadIdentityPools/score-viewer{end}/attribute.repository/angrygorrilla/score_viewer", " ".join(commands[-1]))

    def test_each_app_trusts_only_its_own_branch(self):
        for app, branch in (("prod", "main"), ("dev", "dev")):
            kept = []
            with mock.patch.object(deploy, "in_file", lambda data: kept.append(data) or "x"), mock.patch.object(deploy.os, "remove"):
                plan("setup", "--app", app)
            rule = next(k["--attribute-condition"] for k in kept if "--attribute-condition" in k)
            self.assertEqual(rule, f"assertion.repository == 'angrygorrilla/score_viewer' && assertion.ref == 'refs/heads/{branch}'")

    def test_the_workflow_names_what_setup_makes(self):
        workflow = read(".github", "workflows", "test.yml")
        for app in ("prod", "dev"):
            c = deploy.Config(app)
            self.assertIn(f"projects/{deploy.PROJECT_NUMBER}/locations/global/workloadIdentityPools/{c.pool}/providers/github", workflow)
            self.assertIn(c.deployer, workflow)

    def test_main_waits_for_tests_that_exist(self):
        rules = {r["type"]: r.get("parameters") for r in json.loads(read("deploy", "main-branch-rules.json"))["rules"]}
        workflow = read(".github", "workflows", "test.yml")
        for check in rules["required_status_checks"]["required_status_checks"]:
            name = re.sub(r" \((computer|android|ipad)\)", "", check["context"])
            self.assertTrue(f"\n  {name}:\n" in workflow or f"name: {name} (" in workflow, name)

    def test_the_key_is_never_on_a_command_line(self):
        self.assertIn("--data-file=-", find(plan("setup"), "secrets", "create")[0])

    def test_the_databases_are_protected_and_prods_is_backed_up(self):
        setup = plan("setup")
        self.assertEqual([("--delete-protection" in c) for c in find(setup, "databases", "create")], [True, True])
        self.assertEqual([c[5] for c in find(setup, "schedules", "--recurrence=daily")], ["--database=reader"])

    def test_a_restored_database_can_take_over(self):
        more = ("--app", "prod", "--database", "reader-2")
        self.assertIn("--database=reader-2", find(plan("setup", *more), "backups", "schedules", "--recurrence=daily")[0])
        self.assertIn("READER_DATABASE=reader-2", " ".join(find(plan("deploy", *more), "run", "deploy")[0]))

    def test_scores_are_never_public(self):
        made = find(plan("setup"), "buckets", "create")
        self.assertEqual([("--public-access-prevention" in c) for c in made], [True, True])

    def test_costs_are_capped(self):
        for c in find(plan("setup") + plan("deploy", "--app", "prod"), "run", "deploy"):
            self.assertIn("--max-instances=2", c)

    def test_nothing_cmd_exe_would_split(self):
        for c in [c for what in ALL for c in plan(*what)]:
            self.assertFalse([a for a in c if re.search(r"[|^&<>]", a)], c)


class Google:
    """The running app and its versions, as gcloud tells of them. a, b and c are versions, c the newest."""

    def __init__(self, serving):
        self.serving, self.did = serving, []

    def run(self, _, args, **__):
        self.did.append(args)
        if "describe" in args:
            return json.dumps({"status": {"url": "https://app", "traffic": [
                {"revisionName": self.serving, "percent": 100}, {"revisionName": "c", "tag": "next", "url": "https://next---app"}]}})
        if "revisions" in args:
            def version(name, day, image, ready="True"):
                return {"metadata": {"name": name, "creationTimestamp": f"2027-01-0{day}T00:00:00Z"}, "spec": {"containers": [{"image": image}]},
                        "status": {"conditions": [{"type": "Ready", "status": ready}]}}
            return json.dumps({"x": [version("a", 2, "r/app:aaa"), version("c", 5, "r/app:ccc"), version("page", 1, deploy.PLACEHOLDER),
                                     version("broken", 4, "r/app:bad", "False"), version("b", 3, "r/app:bbb")]}["x"])
        return ""

    def command(self, *args, trouble=None):
        self.tried = []
        with mock.patch.object(deploy.Runner, "run", lambda *a, **k: self.run(*a, **k)), mock.patch.object(deploy.time, "sleep"), \
                mock.patch.object(deploy, "trouble", lambda url: self.tried.append(url) or trouble), \
                mock.patch.dict(os.environ), contextlib.redirect_stdout(io.StringIO()) as out:
            os.environ.pop("GITHUB_OUTPUT", None)
            deploy.main(list(args))
        return out.getvalue()

    def moved(self):
        return [a for c in self.did if "update-traffic" in c for a in c if a.startswith("--to-")]


class Releases(unittest.TestCase):
    def test_a_version_that_works_takes_over(self):
        google = Google("b")
        self.assertIn("Deployed prod: https://app", google.command("deploy", "--app", "prod"))
        self.assertEqual((google.tried, google.moved()), (["https://next---app"], ["--to-latest"]))

    def test_a_version_that_does_not_is_never_shown_to_anyone(self):
        google = Google("b")
        with self.assertRaisesRegex(SystemExit, "still on the old one"):
            google.command("deploy", "--app", "prod", trouble="it is broken")
        self.assertEqual(google.moved(), [])
        self.assertIn("--no-traffic", find(google.did, "run", "deploy")[0])

    def test_undo_goes_back_one_working_version(self):
        google = Google("c")
        self.assertIn("back on bbb", google.command("undo", "--app", "prod"))
        self.assertEqual(google.moved(), ["--to-revisions=b=100"])
        with self.assertRaisesRegex(SystemExit, "no older version"):
            Google("a").command("undo", "--app", "prod")

    def test_status(self):
        self.assertIn("Version bbb: working", Google("b").command("status"))
        self.assertIn("not deployed yet", Google("page").command("status"))


if __name__ == "__main__":
    unittest.main()
