#!/usr/bin/env bash
set -euo pipefail

workdir=$(mktemp -d)
trap 'rm -rf -- "$workdir"' EXIT
python -m venv "$workdir/venv"
python="$workdir/venv/bin/python"
export PIP_DISABLE_PIP_VERSION_CHECK=1

"$python" -m pip install --require-hashes --only-binary=:all: -r .github/ci/investor-requirements.txt
"$python" -m pip install --dry-run --no-index --only-binary=:all: -r data/investors/tools/requirements.txt
"$python" -m pip check
"$python" .github/ci/check_licenses.py python
"$python" .github/ci/test_check_licenses.py
"$python" data/investors/tools/validate.py --include-examples
"$python" data/investors/tools/test_validate.py
