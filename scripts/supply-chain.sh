#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $0 check-tools | sign IMAGE | verify IMAGE | sbom IMAGE OUTPUT | scan IMAGE" >&2
  exit 2
}

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "required tool not found: $1" >&2; exit 1; }
}

command_name="${1:-}"
case "$command_name" in
  check-tools)
    need cosign
    need syft
    need grype
    ;;
  sign)
    [[ $# -eq 2 ]] || usage
    need cosign
    cosign sign --yes "$2"
    ;;
  verify)
    [[ $# -eq 2 ]] || usage
    need cosign
    cosign verify "$2"
    ;;
  sbom)
    [[ $# -eq 3 ]] || usage
    need syft
    mkdir -p "$(dirname "$3")"
    syft "$2" -o cyclonedx-json > "$3"
    ;;
  scan)
    [[ $# -eq 2 ]] || usage
    need grype
    grype "$2" --fail-on high
    ;;
  *) usage ;;
esac
