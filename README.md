# Cooking with Friends

_Working name. The final name is still to be picked._

A social app for rating dishes you cooked yourself. Think of a restaurant-ranking app, but for your own kitchen.

## The idea

- Log a dish you made with photos, the recipe and a category.
- Rank it against your other dishes side by side, or give it a manual score that overrides the ranking.
- Keep variations of a recipe together so you can see which version came out best.
- Follow friends, see what they cooked in a feed, and comment.

## Stack (planned)

- **Front end:** React and TypeScript, built with Vite, to be hosted on Vercel and deployed on every merge to `main`.
- **Back end:** Supabase for the Postgres database, sign-in and photo storage.
- **Server logic:** small serverless functions for things like ranking, so there's no server to run.

## Run it locally

You need Node 22.22.2+ (22.x), 24.15+ (24.x) or 26.x. `.nvmrc` pins 22.22, so `nvm install && nvm use` picks a version that works.

```sh
npm install
npm run dev
```

Then open the address Vite prints, usually http://localhost:5173.

## Useful commands

| Command                | What it does                               |
| ---------------------- | ------------------------------------------ |
| `npm run dev`          | Start the app with hot reload              |
| `npm test`             | Run the unit tests once (Vitest)           |
| `npm run test:watch`   | Re-run tests as you edit                   |
| `npm run lint`         | Lint the whole repo (oxlint)               |
| `npm run typecheck`    | Type-check the project (TypeScript)        |
| `npm run format`       | Format every file (Prettier)               |
| `npm run format:check` | Check formatting without changing files    |
| `npm run build`        | Type-check and build the production bundle |
| `npm run preview`      | Serve the production build locally         |

## Checks on every pull request

GitHub Actions runs `.github/workflows/ci.yml` on every pull request and every push to `main`. It has two checks:

- **Lint, types, tests and build:** formatting, lint, type check, unit tests and a production build.
- **Database migrations and policies:** applies every migration to a fresh Postgres and runs the database tests.

A third check, **Reviewer agent** (`.github/workflows/reviewer.yml`), passes once the pull request carries the label `approved-X`, where `X` is its current head commit (the full 40-character sha). Only the build agent adds that label: after the reviewer agent approves commit `X`, it confirms the head is still `X` and labels it. A new push changes the head commit, so the old label no longer counts and the check goes red until the reviewer agent approves again. The build agent takes old labels off, and deletes them from the repo, once a pull request is merged or a label is out of date.

The check reads the labels the event carried, so re-running a red run in GitHub doesn't pick up a label added since. Adding the label starts a new run.

The workflow runs on `pull_request_target`, so it always uses `main`'s copy and a pull request can't change its own check. It reads only the event's labels and head commit and never runs the pull request's code. Because of that, a pull request that adds or changes this workflow is judged by the copy already on `main`.

### Required before merging

To make `main` wait for all three checks, the repo owner adds a branch rule that requires them (GitHub > Settings > Rules). Add it only once the Reviewer workflow is on `main`, or nothing can merge. Pull requests that were already open get the check on their next push or label change. Nothing merges until CI is green and the reviewer agent has approved the latest commit. The rule asks for no human review: GitHub doesn't let you approve your own pull request, and these are opened from the owner's account.

## Deploys (Vercel)

The repo is set up for Vercel (`vercel.json`): Vite builds the front end into `dist`, every file in `api/` becomes a serverless function, and any other path serves the app so in-app links work on reload. Once the repo is imported into a Vercel project, every pull request gets a preview link and every merge to `main` deploys to production.

`GET /api/health` answers `{"ok": true, "service": "cooking-with-friends"}` and is a quick way to check a deploy.

Keep only endpoint files in `api/`: Vercel turns every file there into its own function. Shared server code goes in `server/`, and tests for it go in `tests/api/`.

To try the functions locally once the Vercel project exists, install the Vercel CLI, run `vercel login` and `vercel link` once, then use `vercel dev` instead of `npm run dev`.

## Database (Supabase)

The database lives in Supabase. Everything about its shape is kept in the repo:

- `supabase/migrations/`: SQL migrations, applied in filename order. Create one with `npm run db:new -- <name>`.
- `supabase/config.jsonc`: settings for the Supabase CLI.
- `.env.example`: the two values the front end needs. Copy it to `.env.local` and fill in the project URL and publishable key from Supabase (Project Settings > API Keys). On Vercel, the Supabase integration sets these as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`), and the app reads those names too (`envPrefix` in `vite.config.ts`). The integration sets them for Production only, so Preview deployments can't reach Supabase unless they're added for Preview too. They're built into the bundle, so redeploy after they change. Never put the secret or service role key in a `VITE_` or `NEXT_PUBLIC_` variable: those are bundled into the browser.

### Testing migrations

`npm run test:db` creates a throwaway Postgres database, applies small stand-ins for Supabase's `auth` and `storage` schemas (`scripts/db/supabase-stubs.sql`), applies every migration, and runs the tests in `tests/db/`, including row-level security checks done as a signed-in user. The stand-ins copy Supabase's permissions: migrations run as a non-superuser, `auth` and `storage` belong to their own admin roles, and sign-ups insert into `auth.users` as Supabase Auth does, so a migration or sign-up trigger that would fail on Supabase fails here too. It needs a Postgres server; set `DATABASE_URL` if yours isn't `postgres://postgres:postgres@localhost:5432/postgres`. CI runs it against Postgres 17 on every pull request.

### Deploying migrations

`.github/workflows/deploy-database.yml` pushes new migrations to the live project after they merge to `main`, using the Supabase CLI version pinned in `package-lock.json`. It stays idle until the repo has the variable `SUPABASE_PROJECT_ID` and the secret `SUPABASE_ACCESS_TOKEN` (GitHub > Settings > Secrets and variables > Actions). After adding them, run the workflow once by hand (Actions > Deploy database migrations > Run workflow) so the migrations already on `main` are applied, and check that run's log.

### Photos

Photos live in two public Supabase Storage buckets, `post-photos` and `avatars`, created by a migration. Anyone with a link can view a photo; only its owner can upload, replace or delete it, inside their own folder (`<user id>/...`). The browser resizes each photo before upload (`src/lib/photos.ts`): a 1600px version for the post page and a 600px one for the feed, as WebP (JPEG in browsers that can't write WebP). This avoids Supabase's paid image transformations. Use a new file name for every upload, since public files are cached. To delete a post, read its photo paths, delete the post, then remove the files through the Storage API: the database removes the `post_photos` rows but can't remove files.

### Sign-in

People sign up and sign in with an email address and password (Supabase Auth). Signing up creates their public profile automatically (`supabase/migrations/*_create_profile_on_sign_up.sql`): the sign-up form sends `username` and `display_name` as user metadata. A username that is missing, malformed or taken is replaced with a generated `user_…` handle, and a missing or malformed display name with "New cook", each on its own; people can change both later. Invited users and any later OAuth sign-ins get the same defaults. The username is never taken from the email address. A profile is created as soon as someone signs up, before they confirm their email.

The app's sign-in screens are at `/sign-in` and `/sign-up` (`src/pages/AuthPages.tsx`). The feed, adding a dish and your own profile need you signed in; other people's profiles and dish pages are public. Supabase keeps the session in the browser, so people stay signed in after a reload. Without the Supabase settings in `.env.local`, the app opens on the sign-in screen with a note that sign-in isn't set up. Tests swap Supabase for an in-memory stand-in (`src/test/fake-auth.tsx`).

`supabase/config.jsonc` only configures the local CLI stack. Locally, email confirmation is off so you can sign in straight away. On the live project, set these in the Supabase dashboard under Authentication: Site URL and Redirect URLs (the Vercel address), "Confirm email" on, and minimum password length 8 with letters and digits.

### Ranking

When someone answers "which was better?" (a row in `comparisons`) or changes a manual score, the app calls `POST /api/rank` with their access token and the category. The function (`server/ranking.ts`) orders their variations in that category, keeping every answer except inside a group of answers that go round in a circle, which stays together and is ordered by overall strength (a Bradley-Terry fit); strength also decides between dishes that were never compared. It reads every answer, a page at a time, and only writes scores that changed. Hand-set scores stay as they are and act as anchors; the rest are spread evenly between their neighbours, 10 at the top and 0 at the bottom, so one variation scores 5.0 and two score 6.7 and 3.3. A variation with no answers yet isn't placed until it has one, unless it's alone in its category. The function writes `variation_scores.ranked_score`; the score shown is the manual score if set, else the ranked one, and a dish shows its best version's score (`dish_scores`).

The function needs the server-only environment variable `SUPABASE_SECRET_KEY` (Supabase: Project Settings > API Keys, a secret key) in Vercel, plus the project URL in `SUPABASE_URL` or `VITE_SUPABASE_URL`. Vercel's Supabase integration sets both `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (the function also accepts `SUPABASE_SERVICE_ROLE_KEY`). Never give the secret key a `VITE_` or `NEXT_PUBLIC_` name.

## Status

Being built task by task from the build sheet. See open pull requests for work in progress.
