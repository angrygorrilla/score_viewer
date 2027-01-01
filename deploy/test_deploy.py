"""Checks the commands deploy.py would run, without running any:  python -m unittest discover -s deploy"""
import contextlib
import io
import os
import re
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import deploy


def plan(what, *more):
    with contextlib.redirect_stdout(io.StringIO()):
        return deploy.main([what, "--project", "p1", "--dry-run", *more]).commands


def find(commands, *words):
    return [c for c in commands if all(w in c for w in words)]


class Plans(unittest.TestCase):
    def test_everything_is_in_the_project(self):
        for c in plan("setup") + plan("deploy") + plan("setup-ci"):
            if c[0] == "gcloud" and c[1] not in ("auth", "projects"):
                self.assertEqual(c[c.index("--project") + 1], "p1", c)

    def test_the_server_gets_only_its_own_database_and_key(self):
        account = "serviceAccount:reader-api@p1.iam.gserviceaccount.com"
        given = [c for c in plan("setup") if account in c]
        self.assertEqual([c[c.index("--role") + 1] for c in given], ["roles/datastore.user", "roles/secretmanager.secretAccessor"])
        self.assertTrue(any(a.startswith("--condition-from-file=") for a in given[0]))

    def test_github_can_change_only_this_app(self):
        given = [c for c in plan("setup-ci") if "serviceAccount:reader-deployer@p1.iam.gserviceaccount.com" in c]
        on_project = [c[c.index("--role") + 1] for c in given if c[1] == "projects"]
        self.assertEqual(on_project, ["roles/serviceusage.serviceUsageConsumer"])

    def test_the_key_is_never_on_a_command_line(self):
        self.assertIn("--data-file=-", find(plan("setup"), "secrets", "create")[0])

    def test_the_database_is_protected_and_backed_up(self):
        setup = plan("setup")
        self.assertIn("--delete-protection", find(setup, "databases", "create")[0])
        self.assertTrue(find(setup, "backups", "schedules", "--recurrence=daily"))

    def test_a_restored_database_can_take_over(self):
        self.assertIn("--database=reader-2", find(plan("setup", "--database", "reader-2"), "backups", "schedules", "--recurrence=daily")[0])
        self.assertIn("READER_DATABASE=reader-2", " ".join(find(plan("deploy", "--database", "reader-2"), "run", "deploy")[0]))

    def test_costs_are_capped(self):
        c = find(plan("deploy"), "run", "deploy")[0]
        self.assertIn("--min-instances=0", c)
        self.assertIn("--max-instances=2", c)

    def test_nothing_cmd_exe_would_split(self):
        for c in plan("setup") + plan("deploy") + plan("setup-ci"):
            self.assertFalse([a for a in c if re.search(r"[|^&<>]", a)], c)


if __name__ == "__main__":
    unittest.main()
