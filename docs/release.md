# CI and releases

Every pull request runs the `CI / Node 24 / ubuntu-latest` test. The
`CI / Node 24 / macos-latest` and `CI / Node 24 / windows-latest` checks are
placeholders on pull requests that only keep the required check names reporting. The
full macOS and Windows suites run on pushes to `main` and Mondays 06:00 UTC. The full
suite checks formatting, lint (including warnings),
types, build, offline tests, generated inventory, production dependency audit, and
package contents including upstream attribution, then installs the packed tarball into
an isolated prefix and runs its `ledgerops --help` and `invoices create --help` with
credential and network access refused. Actions are pinned to full commit IDs.
Dependabot groups npm and GitHub Actions updates separately with a seven-day cooldown.

Release runs only for `v*` tags and requires the tag to equal `v` plus the package version.
The `npm-release` environment must require a reviewer before publishing. The workflow
also checks that protection exists and refuses if it cannot verify it. It uses GitHub
OIDC and `npm publish --provenance`; no stored npm token is used.

Before the first release, an operator must configure the npm trusted publisher for
`darrentmorgan/ledgerops`, workflow `release.yml`, environment `npm-release`, and verify
that the repository visibility supports npm provenance. See the
[npm trusted publishing documentation](https://docs.npmjs.com/trusted-publishers/).
No release or trusted-publisher configuration is performed by the CI change.

## Release PR automation

`release-please.yml` prepares or updates a release PR on `main`, and stays
opt-in while initial release setup is deferred. Pushes to `main` skip the
`Prepare release PR` job unless the repository Actions variable
`RELEASE_PLEASE_ENABLED` is set to `true`. Manual `workflow_dispatch` runs on
`main` always run the job so maintainers can verify prerequisites or trigger a
release PR on demand.

The Node manifest starts from the current package version, `0.1.0`; the first
`v0.1.0` tag and npm publication remain a separate operator step. Later proposals
bump the version from that baseline and update `package.json`, `package-lock.json`,
the manifest, and the existing `CHANGELOG.md`. Conventional commit types from the
repository history (`feat`, `fix`, `docs`, `ci`, and `chore`) have explicit changelog
sections, along with performance, refactoring, test, and build changes.

Merging a release PR lets release-please create its GitHub release and `v*` tag on
the next `main` push run. The tag triggers the existing `release.yml`; npm publishing
still requires approval through `npm-release`. The release-please workflow has no
npm publication step and does not merge its PRs. Its generated PR body warns to hold
the first release PR until npm setup and the separate initial release are complete.

Before enabling automation:

1. Set the repository Actions secret `RELEASE_PLEASE_TOKEN` to a fine-grained
   token restricted to `darrentmorgan/ledgerops`, with Contents, Pull requests,
   and Issues read/write permissions (Issues is used for release labels). Keep it
   out of the repository and maintain its expiry.
2. Set the repository Actions variable `RELEASE_PLEASE_ENABLED` to `true` (or
   trigger `workflow_dispatch` on `main`).

The workflow grants the automatic `GITHUB_TOKEN` no permissions. Whenever the job
runs, a missing or invalid `RELEASE_PLEASE_TOKEN` fails at
`Require repository-scoped release token` before `release-please-action` starts;
there is no fallback to `GITHUB_TOKEN`, whose generated PRs and tags would suppress
CI and the publish workflow. This requirement follows the
[release-please action documentation](https://github.com/googleapis/release-please-action#other-actions-on-release-please-prs).
Repository workflow configuration does not provision that token, configure npm,
create tags, or publish.
