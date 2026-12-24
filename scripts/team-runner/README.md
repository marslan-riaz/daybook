# Nudge Team verifier pilot

One-shot, deterministic local worker. Web owner approves an exact Git commit and named, locally trusted test profile on an Agents task. The worker discovers or claims that approved request, clones the registered local repository into a disposable checkout, confirms the SHA, runs registered commands, and posts a bounded result to the same task atomically. No model calls, auto-merges, or automatic model retries. Tasks stay open for final human review.

## Tests

- Node 24+ and Git: `npm run test:team-runner`. Runs synthetic isolated Git fixtures and the existing disposable Postgres/PostgREST stack.
- `npm run test:hosted` includes the mobile owner approval, worker handoff and non-owner controls checks.
- No real Supabase service, existing desktop data or customer data is used in tests.

## Local configuration (not committed)

The live worker requires explicit local activation, an owner-created separate Auth account with Agents-only grant and worker registration, a public Supabase endpoint and publishable key, and the corresponding Mac Keychain entry with service `NudgeTeamRunner` and the runner account email. Never use the owner account, Zoro account, a service-role key, or a password in a ticket/config.

Example configuration with fictional placeholders:

```json
{
  "endpoint": "https://exampleproject.supabase.co",
  "expectedProjectRef": "exampleproject",
  "publishableKey": "sb_publishable_example",
  "runnerEmail": "runner@example.invalid",
  "keychainService": "NudgeTeamRunner",
  "allowLive": false,
  "git": "/usr/bin/git",
  "runRoot": "/absolute/path/to/private/runner-state",
  "projects": {
    "daybook": {
      "repo": "/absolute/path/to/daybook",
      "profiles": {"unit": {"commands": [{"program": "/absolute/path/to/npm", "args": ["test"], "timeoutMs": 120000}]}}
    }
  }
}
```

Only locally trusted owner-managed configuration defines command paths and arguments. The npm script may need a prepared isolated dependency install; do not share user project node_modules or credentials into arbitrary worktrees. The pilot has a minimal command environment, not an OS sandbox. Before real or untrusted repositories, add filesystem/network confinement and explicit dependency provisioning. No live run until the owner has approved the exact account/host/project and code is reviewed.

The CLI `node scripts/team-runner/worker-cli.mts local-config.json --live-once` is intentionally disabled after the independent Codex review until isolation and authorization hardening pass. The remaining setup contract describes the future opt-in version. It performs one approved verification request; no continuous polling or model invocation. Nudge displays queued, running, verified, failed, blocked or cancelled. If the home Mac is unavailable, approved jobs stay queued. A failed send can reuse the local receipt within lease; an expired/interrupted claim requires human review. The server lease is 30 minutes and automatic reruns are off. This is automated test evidence, **not** an independent Codex review.

## Release guard

Review the additive migration in synthetic/staging first. Keep native Mac cloud mode on its separate branch. Do not deploy the migration or web panel to production before independent review; real credentials, actual Keychain integration, host startup and cross-device real workflow are still unverified. Claude/Codex adapters and any daemon activation are follow-on changes, not silently enabled by the pilot.
