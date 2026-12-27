#!/usr/bin/env bash
set +x
set -euo pipefail

directory=$(dirname -- "${BASH_SOURCE[0]}")
exec /usr/bin/python3 -I "$directory/test-native-certificate.py" policy "$@"
