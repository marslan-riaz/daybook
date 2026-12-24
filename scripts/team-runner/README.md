# Nudge Team verifier pilot

One-shot, deterministic local worker. The web owner approves an exact Git commit and a named, locally registered test profile on an Agents task. The worker claims the request, checks out that commit, asks the server for permission, runs the registered commands and posts a bounded result to the same task. No model calls, merges or automatic reruns. Tasks stay open for final human review.

**Live mode is disabled and must stay disabled.** `worker-cli.mts` and `runner.mts` exit before reading anything. The reason is the first release blocker below.

## Release blockers

1. **No live isolation backend is verified or registered.** A Docker Linux-VM candidate has passed synthetic tests on the connected Mac; see below.
2. The live path (`live.mts`: real endpoint, Keychain, sign-in) has never been run. Only its refusals are tested.
3. Dependencies for a real project need to be provisioned inside the boundary. Do not share `node_modules` or credentials with a checkout.
4. The migration has never been applied to a real Supabase project. Account deletion there runs as Supabase's own Auth role and must be tried in staging.
5. Independent review of this candidate.

## Isolation

A clone, a separate folder and a small environment are **not** a sandbox. Repository code started that way can read and write whatever the account can, use the network, ask the Keychain, forge the local receipts, and leave processes behind.

`isolation.mts` is the contract. Commands run only through a backend, and a backend is accepted only if its id is in `VERIFIED_BACKENDS`, which is empty. Without one nothing is claimed, checked out or run. The one exception, `testing/unconfined.mts`, confines nothing and works only when the repository, state and checkouts all sit beside a `.nudge-synthetic-fixture` marker written by the tests.

Before adding a backend, show on the actual machine, from inside the boundary, by trying:

- writes outside the checkout fail, including through symlinks, hard links and `/tmp`
- `runRoot`, the original repository, the home folder, the Keychain and its agents (XPC/Mach services) cannot be reached
- no network, including localhost, DNS and Unix sockets
- every descendant is gone afterwards, including ones that start their own session (`process.mts` kills the process group only)
- CPU, memory, disk and process limits hold
- `probe()` measures these each time instead of returning constants

A disposable Docker Linux VM candidate is implemented under `testing/docker-*` for trusted synthetic fixtures only. It is explicitly **not registered in VERIFIED_BACKENDS**, and both live entry points remain disabled. A dedicated native macOS VM/sandbox remains a separate task: Docker cannot run a Tauri/macOS-native test bundle.

### Portable Docker candidate (synthetic only)

On an authorized machine with a running local Docker Engine, use the pinned official Node 24 image:

```sh
docker pull docker.io/library/node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
export NUDGE_DOCKER_BIN=/absolute/path/to/docker
export NUDGE_DOCKER_SOCKET=/absolute/path/to/local/docker.sock
npm run test:team-runner-docker
```

The tests opt into the local Unix socket; the worker uses an empty private Docker config, explicit local socket, pinned digest and `--pull never`. Effective container config is inspected before startup: no host mounts, ports, privileges or network, non-root user, read-only root, capabilities dropped, no-new-privileges, 0.5 CPU, 256 MiB RAM, 64 processes and a 64 MiB disposable work filesystem. Only the tiny synthetic script crosses the boundary; no checkout directory, model or database credentials, host Docker socket, or Git metadata are mounted. Containers are uniquely named and forcibly removed on timeout, with cleanup verified. Fixtures validate host-path inaccessibility, external network denial (container loopback remains internal), denied outside writes, symlink/hard-link behavior, resource limits, detached-child cleanup and one owner-approved synthetic Nudge job posting a receipt exactly once. These are on-device checks, not universal security guarantees. Validate the image and tests on the target architecture/host before using the candidate.

**Not a live backend:** this bridge supports one small Node fixture, with no general snapshot/dependency provisioning. The host-side Git preparation for real projects must be isolated or replaced with a verified trusted materializer. A production backend needs resource/identity confinement and host-specific proof, independent project pinning, versioned test profiles, serialized receipt recovery, real Supabase staging and credentials verification. Do not enable the CLI simply because the synthetic probe passes.

Kept apart already: `runRoot` (claims, lease tokens, receipts) and `workRoot` (checkouts) must be separate folders, and neither may overlap the repository. Results are held in memory during a run and rewritten at the end. This is separation of files, not protection; only the backend can enforce it.

## What a receipt proves

The server checks that a report is complete and matches the approval: exact fields and sizes, approved revision and profile, ordered steps and, for `verified`, at least one step, every exit code 0, no timeout and a removed checkout. It cannot check that the commands ran. **The worker's identity is the attestation boundary: a compromised worker or its credential can send a consistent false report.** A receipt is not an independent review.

## Rules

| Situation | What happens |
| --- | --- |
| Before the first command | `nudge_runner_begin` checks registration, access, lease, approver and exact task revision again. Given once per request. |
| Permission refused | Not run. Kept in `quarantine/`. Other work continues. |
| Permission reply lost | Not run. Reported blocked. |
| Result not delivered | Kept in `outbox/`, sent once per call. Never run again. |
| Result refused (`NR001`) | `quarantine/`, not sent again. |
| Interrupted run | Never repeated. Set aside when the 30-minute lease ends; the owner cancels the request. |
| Claim reply lost | The request shows as running until the lease ends; the owner cancels it. |
| Task edited, completed or soft-deleted | The request ends as blocked at its next step, without a receipt. |
| Task permanently deleted or space restored | Active requests are cancelled. History stays. |
| Runner revoked, or given a second space | Active requests are cancelled for good, even if access is given back. Registration itself survives losing and regaining the space. |
| Runner's or approver's account deleted | Active requests are cancelled. History stays without the account. |

`nudge_private.runner_jobs` is the record. The comment on the task is a readable copy: members, including the owner, cannot add, edit or delete one through the API. Restoring a backup can leave it out, and a restored receipt that does not match a finished job is turned into an ordinary comment by "Nudge Runner (copy)". Moving a task to another space does the same to the copy that moves. Someone with direct database access can change anything.

The migration states the lock order. Deleting an account at the same moment as its approval or claim is outside that order; Postgres may stop one of the two, which then changes nothing.

## Tests

- Node 24+ and Git: `npm run test:team-runner`. Synthetic Git fixtures and the disposable Postgres/PostgREST stack.
- `npm run test:cloud` covers moving a task that has a receipt; `npm run test:hosted` covers the owner's screen and the handoff.
- `npm run test:team-runner-docker` runs only the optional Docker synthetic tests under a preinstalled local engine; no runtime installation or network pull is performed by the tests.
- No real Supabase service, existing desktop data or customer data is used.

### Synthetic verification checkpoint · 2026-12-24

In `2f0dc3d`, an authorized run consumes the invocation’s one-job budget even if the server permanently refuses its receipt. The [regression tests](./worker.test.mts) cover both fresh and recovered claims. In both cases the second job stays queued for another invocation.

- `npm run test:team-runner` passed all 38 runner, worker and queue tests before commit. The tested patch matched the committed diff exactly.
- `npm run test:team-runner-docker` passed all 4 [isolation](./testing/docker-probe.test.mts) and [queue](./testing/docker-queue.test.mts) tests at `2f0dc3d`.

Both suites had zero failures and zero skips. These results cover only synthetic fixtures on the tested Mac. Arbitrary repository execution and production readiness remain unverified. No live backend is verified. Live mode stays disabled and all [release blockers](#release-blockers) remain in effect.

## Future live configuration (not committed, not usable yet)

Needs an owner-created separate Auth account with only the Agents space, registered as a runner, and a Mac Keychain entry with service `NudgeTeamRunner` and that account's email. Never the owner account, the Zoro account, a service-role key, or a password in a ticket or config. Unknown settings are refused, `allowLive` must be exactly `true`, the endpoint must be the exact origin of the 20-character project ref, and the key must be a publishable one. The credential is read only after all of that and the isolation check.

```json
{
  "endpoint": "https://exampleprojectref000.supabase.co",
  "expectedProjectRef": "exampleprojectref000",
  "publishableKey": "sb_publishable_example0",
  "runnerEmail": "runner@example.invalid",
  "keychainService": "NudgeTeamRunner",
  "allowLive": false,
  "git": "/usr/bin/git",
  "runRoot": "/absolute/path/to/private/runner-state",
  "workRoot": "/absolute/path/to/disposable/checkouts",
  "projects": {
    "daybook": {
      "repo": "/absolute/path/to/daybook",
      "profiles": {"unit": {"commands": [{"program": "/absolute/path/to/npm", "args": ["test"], "timeoutMs": 120000}]}}
    }
  }
}
```

Keep native Mac cloud mode on its separate branch. Do not deploy the migration or web panel to production before independent review.
