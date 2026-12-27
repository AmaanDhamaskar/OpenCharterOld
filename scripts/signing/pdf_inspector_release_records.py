"""Check public release records without approving or downloading release artifacts."""

import json
from pathlib import Path
import re
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_inspector_pins import VERSIONS, WHEELS
from pdf_inspector_qualification import CURL, MIB, QualificationFailure, run


ADVISORY = "GHSA-rr9w-vmjp-9cg9"
CVE = "CVE-2026-137940"
PUBLIC_ADVISORY = (
    "https://raw.githubusercontent.com/github/advisory-database/main/"
    f"advisories/github-reviewed/2026/12/{ADVISORY}/{ADVISORY}.json"
)


def fetch(work, url):
    try:
        response = run([
            CURL, "-q", "--silent", "--proto", "=https", "--noproxy", "*",
            "--connect-timeout", "5", "--max-time", "12", "--max-filesize", str(MIB),
            "--write-out", "\n%{http_code}", url,
        ], work, "Public dependency record download failed.", seconds=14, offline=False, capture=True)
    except QualificationFailure:
        return None, b""
    body, _, status = response.rpartition(b"\n")
    if not re.fullmatch(rb"[1-5][0-9]{2}", status):
        return None, b""
    return int(status), body


def json_record(work, url):
    status, body = fetch(work, url)
    if status != 200:
        raise QualificationFailure("A public JSON release record was unavailable.")
    return json.loads(body)


def check_pypi(work):
    for name, pinned in VERSIONS.items():
        record = json_record(work, f"https://pypi.org/pypi/{name}/{pinned}/json")
        if record["info"]["version"] != pinned:
            raise QualificationFailure("Unexpected PyPI release version.")
        files = {file["filename"]: file for file in record["urls"]}
        for (package, _), wheel in WHEELS.items():
            if package == name:
                file = files[wheel.filename]
                if file["yanked"] or (
                    file["size"], file["digests"]["sha256"], file["url"],
                ) != (wheel.size, wheel.sha256, wheel.url):
                    raise QualificationFailure("Pinned wheel differs from its PyPI release record.")
    print("PyPI wheel identities matched both native locks.")


def check_advisory(work):
    record = json_record(work, PUBLIC_ADVISORY)
    if record["id"] != ADVISORY or CVE not in record["aliases"]:
        raise QualificationFailure("Unexpected Pillow advisory identity.")
    affected = [
        event for package in record["affected"]
        if package["package"] == {"ecosystem": "PyPI", "name": "pillow"}
        for version_range in package["ranges"]
        for event in version_range["events"]
    ]
    if not affected:
        raise QualificationFailure("Expected a Pillow version range in the advisory.")
    if {"last_affected": VERSIONS["pillow"]} in affected:
        print(f"{ADVISORY} lists the synthetic Pillow pin as the last affected version.")
    if any("fixed" in event for event in affected):
        print(f"{ADVISORY} lists a fixed version for separate release qualification.")
    else:
        print(f"{ADVISORY} has no published fixed version.")


def check_distributions(work):
    sources = {
        "Debian": f"https://security-tracker.debian.org/tracker/{CVE}",
        "Ubuntu": f"https://ubuntu.com/security/cves/{CVE}.json",
    }
    for name, url in sources.items():
        status, _ = fetch(work, url)
        if status is None:
            print(f"{name} official CVE endpoint unavailable.")
        else:
            print(f"{name} official CVE endpoint returned HTTP {status}.")


def main():
    with tempfile.TemporaryDirectory(prefix="inspector-records-") as directory:
        work = Path(directory)
        check_distributions(work)
        try:
            check_advisory(work)
            check_pypi(work)
            release = json_record(work, "https://api.github.com/repos/python-pillow/Pillow/releases/latest")
            tag = release["tag_name"]
            if not re.fullmatch(r"v?[0-9]+\.[0-9]+\.[0-9]+", tag):
                raise QualificationFailure("Unexpected upstream Pillow release tag.")
            print(f"Pillow current upstream release: {tag}.")
        except (QualificationFailure, OSError, KeyError, TypeError, ValueError):
            print("Public advisory or wheel provenance could not be confirmed.", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
