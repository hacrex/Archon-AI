# Third-party attribution process

Archon AI is Apache-2.0 software. This process keeps dependency and runtime attribution reviewable when versions change.

## Before adding or upgrading a dependency

1. Record the exact version in `go.mod`, `go.sum`, `sdk/python/pyproject.toml`, a lockfile, or the deployment manifest.
2. Check the upstream repository and the package's distributed license and notice files.
3. Flag copyleft, source-available, or usage-restricted terms for maintainer review before merging.
4. Update `NOTICE` with the component name, exact version, license, purpose, and upstream URL.
5. Preserve any required copyright, license, and notice text in a redistributable bundle.
6. Run the dependency verification and vulnerability checks in CI.

## Review cadence

Review direct dependencies, transitive dependency changes, GitHub Actions, and runtime images at least once per release. Dependabot opens update pull requests for Go modules and GitHub Actions. Reviewers must verify that an update does not change the applicable license or introduce a new redistribution obligation.

## Generating the review list

Use these commands from the repository root:

```bash
go list -m all
go mod verify
grep -RInE 'license|copyright|notice|copying' . --exclude-dir=.git
```

For a release, compare the output with `NOTICE`, record any changed license text, and attach the review to the release evidence package described in [`docs/PUBLIC_PREVIEW_RELEASE_GATES.md`](PUBLIC_PREVIEW_RELEASE_GATES.md).

## Scope

`NOTICE` covers Archon AI source attribution, direct Go dependencies, and the pinned local runtime images. Optional integrations listed in design documents are not bundled or supported by the current preview unless their specific license and notice requirements are reviewed and added before distribution.
