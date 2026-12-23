# Hosted Nudge: release steps

Replaces the Personal-only pilot with the full web app. **Nothing here has been run against a real Supabase project or Vercel.** The SQL steps, undo and restore were rehearsed with synthetic data on a local Postgres 17 (`scripts/cloud-test/upgrade.test.ts`, which runs the same files).

Placeholders: `PROD_REF`, `STAGING_REF` (Supabase project refs), `OWNER_UUID` (the owner's id in that project's Authentication → Users). Each project has its own ids.

## 0. Stop here until approved

Production needs an explicit go-ahead for each of: applying SQL, deploying, and any grant to another account. Do staging first, all of it.

## 1. Separate databases

In the Nudge Vercel project, Settings → Environment Variables:

| Variable | Production | Preview and Development |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | `https://PROD_REF.supabase.co` | `https://STAGING_REF.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | production `sb_publishable_…` | staging `sb_publishable_…` |
| `NUDGE_PRODUCTION_REF` | `PROD_REF` | `PROD_REF` |

The build fails if Preview points at the production project, if Production points anywhere else, or if `NUDGE_PRODUCTION_REF` is missing. Set it **before** the branch is pushed, or preview builds fail.

In both Supabase projects: sign-up and anonymous sign-in off, and API "Max rows" at 1000 or more.

## 2. Staging rehearsal

1. In the staging project, start from the pilot: apply `20261223070100_personal_cloud_pilot.sql` if it is not there. Add synthetic accounts and tasks only. Never copy production data into staging.
2. Do steps 3 to 7 with the staging project, then the recovery in step 8, then step 5 again.
3. This is the first run on real Supabase Auth: check a wrong password, sign-out, and a session left open for more than an hour (token refresh).

## 3. Back up

Use the project's **Session pooler** or direct connection string and pg_dump 17 or newer (not older than the server). The database password is asked for; do not put it in the command.

```sh
umask 077
pg_dump "postgresql://postgres.PROD_REF@HOST:5432/postgres" -W -Fc \
  --schema=public --schema=nudge_private --schema=auth -f nudge-before-release.dump
pg_restore --list nudge-before-release.dump | grep nudge_pilot_tasks
```

Keep the file outside the repo: it holds task text and password hashes. Restore it once into a throwaway database to prove it opens (step 8C). Also note any backup Supabase itself shows under Database → Backups.

## 4. Preflight

1. Run `supabase/release/preflight.sql` in the SQL editor and save the result: tasks, completed and fingerprint per account.
2. Confirm which row is the owner. If **another** account has tasks, stop: those are not carried over (Personal is shared with whoever gets access to it). They stay readable in the pilot table.
3. Confirm the project has only the pilot: `select to_regclass('public.nudge_tasks');` must be null. If it is not, `20261223140000_workspaces.sql` is already there; skip that file.

## 5. Migrate and cut over

Choose a quiet moment. Between 5.2 and the end of step 6, saving in the old web app fails with an error; nothing is lost. The Mac app is not involved.

1. In the SQL editor, run the whole of each file, in order. Each is one transaction, so a failure leaves nothing behind:
   - `supabase/migrations/20261223140000_workspaces.sql`
   - `supabase/migrations/20261223180000_release_cutover.sql`

   The old web app keeps working. If migrations are tracked with the Supabase CLI, use `supabase db push --dry-run` and then `supabase db push` instead, not both ways.
2. Run preflight again (tasks may have changed), then:
   ```sql
   select nudge_private.cutover('OWNER_UUID');
   ```
   `added` must equal the owner's task count, and `keptNewerInApp` must be empty.
3. Run `supabase/release/verify.sql`. Every `ok` must be true and the fingerprint must equal the one from preflight. If not, go to step 8A.

## 6. Deploy

1. Merge the approved release branch into `main` and let Vercel build Production, or promote an approved **Production** build. Never promote a Preview build: it contains the staging address.
2. Note the previous Production deployment's URL for step 8A. No DNS change is needed.

## 7. Smoke test

Use a task named `Smoke test` and delete it at the end.

- [ ] Signed out in a private window: only the sign-in form; no task text in the page or network responses.
- [ ] Owner signs in: All spaces, Office, Personal, Agents.
- [ ] Personal has the expected number of tasks; open two pending and two completed ones from the old app.
- [ ] Settings → People and access: nobody else has any space.
- [ ] Add a task on the computer; it appears on the phone within 15 seconds. Complete it there; the computer follows.
- [ ] Reload; the task is still there. Add and complete a reminder; attach an image.
- [ ] Browser console shows no errors.
- [ ] The installed Mac app still opens with its own data.

Granting access comes later and needs its own approval. Intended grants: Zoro gets Personal and Agents; a worker account gets Agents only. Every new account starts with nothing.

## 8. Recovery

**A. Back to the old web app** (new app broken, or verify failed):

1. ```sql
   select nudge_private.cutover_undo();
   ```
2. In Vercel, use Instant Rollback to the previous Production deployment.
3. Old tasks are exactly as they were at the cutover. Work done in the new app stays in the new tables but **does not show in the old app**.
4. To go forward again, repeat step 5.2 onward. Tasks changed only in the old app are updated, new ones added; tasks changed in both keep the new app's copy and are listed in `keptNewerInApp` (compare them with `nudge_pilot_tasks` by hand). `verify.sql` reports false on its first two rows after such a merge if any task was edited or deleted in the new app; that is expected.

**B. A migration failed:** nothing was applied. Keep the old app, save the error, stop.

**C. Rows lost or damaged:** never restore over Production. Restore into a new, empty database, check it with `preflight.sql`, then copy back only the rows needed:

```sh
createdb nudge_check
pg_restore --clean --if-exists -d nudge_check nudge-before-release.dump
```

On plain Postgres, first create the roles `anon`, `authenticated` and `service_role`; errors about Supabase's own roles and extensions can be ignored, errors about `nudge_` tables cannot.

**D. Remove someone at once:** Settings → People and access, or `delete from nudge_private.memberships where user_id = '…';`. It applies to their next request.
