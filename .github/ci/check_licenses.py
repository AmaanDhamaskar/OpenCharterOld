"""Check installed dependency licence declarations against the CI allowlist."""

import argparse
from importlib import metadata
import json
from pathlib import Path
import sys


def npm_licenses(report):
    for license_id, packages in report.items():
        for package in packages:
            name, versions = package["name"], package["versions"]
            if not isinstance(name, str) or not isinstance(versions, list):
                raise ValueError("Malformed pnpm package entry")
            yield name, ", ".join(versions), license_id


def python_licenses():
    for distribution in metadata.distributions():
        package = distribution.metadata
        yield (
            package["Name"],
            package["Version"],
            package.get("License-Expression") or package.get("License"),
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ecosystem", choices=["npm", "python"])
    args = parser.parse_args()
    policy = Path(__file__).with_name("allowed-licenses.txt").read_text(encoding="utf-8")
    allowed = {line.strip() for line in policy.splitlines() if line and not line.startswith("#")}

    try:
        licenses = list(
            npm_licenses(json.load(sys.stdin)) if args.ecosystem == "npm" else python_licenses()
        )
    except (TypeError, ValueError, AttributeError, KeyError):
        print("Invalid dependency licence report.", file=sys.stderr)
        return 1

    if not licenses:
        print("Dependency licence report is empty.", file=sys.stderr)
        return 1

    failed = False
    for name, version, license_id in licenses:
        if not name or not version or license_id not in allowed:
            print(f"Unapproved licence for {name!r} ({version!r}): {license_id!r}", file=sys.stderr)
            failed = True
    if failed:
        return 1

    print(f"Checked licence declarations for {len(licenses)} package entries.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
