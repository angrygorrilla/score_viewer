"""Starts the container as Cloud Run does, beside a Firestore emulator on port 8086, and checks that it works:

    python deploy/try_container.py score-viewer
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import deploy

AT = "http://127.0.0.1:8099"


def get(path, body=None, **headers):
    request = urllib.request.Request(AT + path, None if body is None else json.dumps(body).encode(),
                                     {"Content-Type": "application/json", **{k.replace("_", "-"): v for k, v in headers.items()}})
    try:
        with urllib.request.urlopen(request, timeout=60) as r:
            return r.status, r.read().decode("utf-8", "replace"), r.headers
    except urllib.error.HTTPError as r:
        return r.code, r.read().decode(), r.headers


def check(what, ok):
    print(("ok   " if ok else "FAIL ") + what, flush=True)
    if not ok:
        raise SystemExit(1)


name = "score-viewer-try"
subprocess.run(["docker", "rm", "-f", name], capture_output=True)
subprocess.run(["docker", "run", "-d", "--name", name, "--network=host", "--memory=512m", "-e", "PORT=8099",
                "-e", "FIRESTORE_EMULATOR_HOST=127.0.0.1:8086", "-e", "READER_PROJECT=demo-score-viewer", "-e", "READER_DATABASE=reader",
                "-e", "READER_ADMIN_KEY=sesame", "-e", "READER_ACCOUNT=reader@example.com", "-e", "READER_LABEL=dev",
                "-e", "READER_BUCKET=try-scores", "-e", "STORAGE_EMULATOR_HOST=http://127.0.0.1:4443", sys.argv[1]], check=True)
try:
    for _ in range(60):
        try:
            if get("/api/hello")[0] == 200:
                break
        except OSError:
            time.sleep(0.5)
    status, page, headers = get("/")
    check("the app is served", status == 200 and "<title>Score Viewer (dev)</title>" in page)
    check("with its safety headers", "default-src 'self'" in headers["Content-Security-Policy"] and headers["Strict-Transport-Security"])
    script = re.search(r'src="\./(assets/[^"]+\.js)"', page)[1]
    check("its code is there, and kept by browsers", "immutable" in get(f"/{script}")[2]["Cache-Control"])
    check("so are the decoders for scans", get("/pdfjs/wasm/jbig2.wasm")[2]["Content-Type"] == "application/wasm")
    check("and the offline copy", "const FILES = [" in get("/service-worker.js")[1])
    check("nobody gets in without joining", get("/api/sync")[0] == 401)
    check("or makes a group without the key", get("/api/admin/groups", {"name": "x"}, X_Admin_Key="no")[0] == 403)
    check("the database answers", json.loads(get("/api/admin/groups", X_Admin_Key="sesame")[1]) == {"groups": []})
    status, answer, _ = get("/api/admin/groups", {"name": "Band", "folder": "some-folder-id-123"}, X_Admin_Key="sesame")
    check("a folder it can't see is explained", status == 400 and "Share the folder with reader@example.com" in answer)
    bucket = urllib.request.Request("http://127.0.0.1:4443/storage/v1/b", b'{"name": "try-scores"}', {"Content-Type": "application/json"})
    urllib.request.urlopen(bucket, timeout=30).close()
    group = json.loads(get("/api/admin/groups", {"name": "Band"}, X_Admin_Key="sesame")[1])
    me = {"Authorization": "Bearer " + json.loads(get("/api/join", {"code": group["leader_code"], "name": "Lee"})[1])["token"]}
    pdf, pieces = b"%PDF-1.7 " + os.urandom(9 * 1024 * 1024), 8 * 1024 * 1024
    for n in range(2):
        piece = urllib.request.Request(f"{AT}/api/uploads/up/{n}", pdf[n * pieces:(n + 1) * pieces], me, method="PUT")
        urllib.request.urlopen(piece, timeout=60).close()
    made = json.loads(get("/api/scores", {"upload": "up", "pieces": 2, "size": len(pdf), "title": "Reel", "folder": "Reels"}, **me)[1])
    with urllib.request.urlopen(urllib.request.Request(f"{AT}/api/scores/{made['id']}/file", headers=me), timeout=60) as answer:
        check("a score that is added comes back the same", answer.read() == pdf)
    who = subprocess.run(["docker", "exec", name, "python", "-c", "import os; print(os.getuid())"], capture_output=True, text=True).stdout.strip()
    check("it doesn't run as root", who not in ("", "0"))
    check("the check before a release passes it", deploy.trouble(AT) is None)
    subprocess.run(["docker", "pause", "firestore"], check=True)
    problem = deploy.trouble(AT)
    subprocess.run(["docker", "unpause", "firestore"], check=True)
    check(f"and stops one that can't reach its database: {problem}", "database" in str(problem))
    began = time.time()
    subprocess.run(["docker", "stop", "-t", "9", name], capture_output=True)
    check("it stops when told to", time.time() - began < 5)
except BaseException:
    print(subprocess.run(["docker", "logs", name], capture_output=True, text=True))
    raise
finally:
    subprocess.run(["docker", "rm", "-f", name], capture_output=True)
