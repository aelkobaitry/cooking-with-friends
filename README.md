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
| `npm run test:e2e`     | Run the end-to-end tests (see below)       |
| `npm run lint`         | Lint the whole repo (oxlint)               |
| `npm run typecheck`    | Type-check the project (TypeScript)        |
| `npm run format`       | Format every file (Prettier)               |
| `npm run format:check` | Check formatting without changing files    |
| `npm run build`        | Type-check and build the production bundle |
| `npm run preview`      | Serve the production build locally         |

## Checks on every pull request

GitHub Actions runs `.github/workflows/ci.yml` on every pull request and every push to `main`. It has three checks:

- **Lint, types, tests and build:** formatting, lint, type check, unit tests and a production build.
- **Database migrations and policies:** applies every migration to a fresh Postgres and runs the database tests.
- **End-to-end tests:** runs the app in Chromium against a local Supabase stack (see End-to-end tests below). On failure, the Playwright report is attached to the run as `playwright-report`.

Every pull request also gets a review from the reviewer agent before it merges. The build agent runs it on each pull request, takes in its findings, and runs it again after changes until it approves. That review happens in the build agent's session, not as a GitHub check.

### Required before merging

To make `main` wait for CI, the repo owner adds a branch rule (GitHub > Settings > Rules) that requires the three checks above to pass. The rule asks for no human review: GitHub doesn't let you approve your own pull request, and these are opened from the owner's account.

## Deploys (Vercel)

The repo is set up for Vercel (`vercel.json`): Vite builds the front end into `dist`, every file in `api/` becomes a serverless function, and any other path serves the app so in-app links work on reload. Once the repo is imported into a Vercel project, every pull request gets a preview link and every merge to `main` deploys to production.

`GET /api/health` answers `{"ok": true, "service": "cooking-with-friends"}` and is a quick way to check a deploy.

Keep only endpoint files in `api/`: Vercel turns every file there into its own function. Shared server code goes in `server/`, and tests for it go in `tests/api/`.

`npm run dev` serves the functions too (`scripts/vite-api.ts`), with every variable from `.env.local` available to them, so `SUPABASE_SECRET_KEY` there lets ranking and username sign-in work locally. `vercel dev` (Vercel CLI, after `vercel login` and `vercel link`) also works and is closer to production.

## Database (Supabase)

The database lives in Supabase. Everything about its shape is kept in the repo:

- `supabase/migrations/`: SQL migrations, applied in filename order. Create one with `npm run db:new -- <name>`.
- `supabase/config.jsonc`: settings for the Supabase CLI.
- `.env.example`: the two values the front end needs. Copy it to `.env.local` and fill in the project URL and publishable key from Supabase (Project Settings > API Keys). On Vercel, the Supabase integration sets these as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`), and the app reads those names too (`envPrefix` in `vite.config.ts`). The integration sets them for Production only, so Preview deployments can't reach Supabase unless they're added for Preview too. They're built into the bundle, so redeploy after they change. Never put the secret or service role key in a `VITE_` or `NEXT_PUBLIC_` variable: those are bundled into the browser.

### Testing migrations

`npm run test:db` creates a throwaway Postgres database, applies small stand-ins for Supabase's `auth` and `storage` schemas (`scripts/db/supabase-stubs.sql`), applies every migration, and runs the tests in `tests/db/`, including row-level security checks done as a signed-in user. The stand-ins copy Supabase's permissions: migrations run as a non-superuser, `auth` and `storage` belong to their own admin roles, and sign-ups insert into `auth.users` as Supabase Auth does, so a migration or sign-up trigger that would fail on Supabase fails here too. It needs a Postgres server; set `DATABASE_URL` if yours isn't `postgres://postgres:postgres@localhost:5432/postgres`. CI runs it against Postgres 17 on every pull request.

### Deploying migrations

`.github/workflows/deploy-database.yml` pushes new migrations to the live project after they merge to `main`, using the Supabase CLI version pinned in `package-lock.json`. It stays idle until the repo has the variable `SUPABASE_PROJECT_ID` (the project's reference id) and the secret `SUPABASE_ACCESS_TOKEN` (a Supabase personal access token), both set in GitHub > Settings > Secrets and variables > Actions. After adding them, run the workflow once by hand (Actions > Deploy database migrations > Run workflow) so the migrations already on `main` are applied, and check that run's log.

### Photos

Photos live in two public Supabase Storage buckets, `post-photos` and `avatars`, created by a migration. Anyone with a link can view a photo; only its owner can upload, replace or delete it, inside their own folder (`<user id>/...`). The browser resizes each photo before upload (`src/lib/photos.ts`): a 1600px version for the post page and a 600px one for the feed, as WebP (JPEG in browsers that can't write WebP). This avoids Supabase's paid image transformations. Use a new file name for every upload, since public files are cached. To delete a post, read its photo paths, delete the post, then remove the files through the Storage API: the database removes the `post_photos` rows but can't remove files.

### Photo cleanup

Files no post or profile uses (left by deleted dishes, posts or accounts, replaced profile pictures, or uploads abandoned partway) are removed once a day by `GET /api/cleanup-photos` (`server/photo-cleanup-handler.ts`), run by Vercel Cron (`vercel.json`, 11:00 UTC; on the Hobby plan Vercel may run it any time in that hour). It only touches files over a day old, so uploads in progress are safe, and deletes them through the Storage API in batches of 100, up to 5,000 a run; the rest wait for the next day. It uses the same server environment variables as ranking (below), plus `CRON_SECRET`: any long random value, set by the repo owner in Vercel (Project Settings > Environment Variables, for Production). Vercel sends it with each cron call, and the job refuses to run without it. Cron jobs run only on production deployments.

### Unconfirmed sign-up cleanup

Sign-ups whose email was never confirmed are deleted after 7 days, so they don't hold a username: `GET /api/cleanup-sign-ups` (`server/sign-up-cleanup-handler.ts`) runs daily at 12:00 UTC (on the Hobby plan, any time in that hour), lists them with `public.stale_unconfirmed_users()` and deletes each through the Auth admin API, which also removes their profile. The 7 days count from the last confirmation email, so sending it again gives them another week. It only deletes email-and-password sign-ups: never invited users, anyone with a confirmed phone, anonymous users, anyone who signed in with OAuth or single sign-on, or anyone who has ever signed in. A sign-up that fails to delete is skipped and the others still go; the run stops after 3 failures in a row, and answers with an error whenever any failed. It deletes up to 500 a run and answers with counts only. It uses the same `CRON_SECRET` and server environment variables as the photo cleanup.

### Sign-in

People sign up with an email address and password (Supabase Auth), and sign in with their email or username and password, or with a link emailed to them. Signing up creates their public profile automatically (`supabase/migrations/*_create_profile_on_sign_up.sql`, last changed in `*_display_name_defaults_to_username.sql`): the sign-up form sends `username` as user metadata. A username that is missing, malformed or taken is replaced with a generated `user_…` handle, which people can change later. The sign-up form checks a username as it's typed (once it fits the rules, after a short pause) and says whether it's free; it won't submit a taken one, and checks again on submit. Editing a profile does the same, skipping the person's own current username. Two people can still race for the same name between that check and the sign-up: the database keeps usernames unique, so the second one gets a generated `user_…` handle, and the check-email screen tells them so they can change it later. If the check can't reach the server, the form says so and lets the database decide. The app shows only usernames for now; the `display_name` column stays and is set to the username when no name is sent. Invited users and any later OAuth sign-ins get the same defaults. The username is never taken from the email address. A profile is created as soon as someone signs up, before they confirm their email.

The app's sign-in screens are at `/sign-in` and `/sign-up` (`src/pages/AuthPages.tsx`). The feed, adding a dish (or a new version of one, at `/d/:dishId/new`) and your own profile need you signed in; other people's profiles, dish pages and a dish's version history (`/d/:dishId`) are public. Comparing two of your own versions side by side (`/d/:dishId/compare`) needs you signed in. Anyone can find people by username at `/people` (the search button on the feed), with the search kept in the address as `?q=`; it lists up to 20 usernames that start with the search, then ones that contain it (`public.search_profiles`), and following someone from their profile still needs you signed in. Anyone can read a dish's comments (on its post page); writing one, or deleting your own, needs you signed in. Supabase keeps the session in the browser, so people stay signed in after a reload. Without the Supabase settings in `.env.local`, the app opens on the sign-in screen with a note that sign-in isn't set up. Tests swap Supabase for an in-memory stand-in (`src/test/fake-auth.tsx`).

`supabase/config.jsonc` only configures the local CLI stack. Locally, email confirmation is off so you can sign in straight away (the end-to-end tests need it on; see End-to-end tests). On the live project, set these in the Supabase dashboard under Authentication: Site URL and Redirect URLs (the Vercel address), "Confirm email" on, and minimum password length 8 with letters and digits.

Username sign-ins go through `POST /api/sign-in` (`server/sign-in-handler.ts`), which looks up the email for the username and signs in on the server, so the browser never learns the email behind a username unless the password is right. It needs the same server environment variables as ranking (below). Because these sign-ins all come from Vercel's servers, they share one Supabase per-IP sign-in rate limit, so a burst of tries from anyone can briefly stop username sign-in for everyone; signing in with an email still works then. Emailed links (`signInWithOtp`, existing accounts only) come back to `/sign-in?next=…`; on an address other than the Site URL, that path must be allowed in Redirect URLs (for example `https://<address>/**`). They also need custom SMTP (Authentication > Emails > SMTP Settings): Supabase's built-in email only sends to the project's team members, about 2 an hour.

After signing up, the check-email screen has a button to send the confirmation email again (`auth.resend`), with the same redirect as sign-up. Supabase sends at most one a minute to each address, so the button waits 60 seconds after each send, with a countdown.

"Forgot password?" on the sign-in screen emails a reset link (`resetPasswordForEmail`) that comes back to `/reset-password` to choose a new password; like sign-in links, it needs the custom SMTP sender to reach friends, and on an address other than the Site URL, `/reset-password` must be allowed in Redirect URLs (otherwise Supabase sends people to the Site URL, and the app moves them on to `/reset-password`).

### Ranking

When someone answers "which was better?" (a row in `comparisons`) or changes a manual score, the app calls `POST /api/rank` with their access token and the category. The function (`server/ranking.ts`) orders their variations in that category, keeping every answer except inside a group of answers that go round in a circle, which stays together and is ordered by overall strength (a Bradley-Terry fit); strength also decides between dishes that were never compared. It reads every answer, a page at a time, and only writes scores that changed. Hand-set scores stay as they are and act as anchors; the rest are spread evenly between their neighbours, 10 at the top and 0 at the bottom, so one variation scores 5.0 and two score 6.7 and 3.3. Where no answer decides between two anchors, the higher score goes first. Saved ranked scores never decide the order, so ranking again with nothing new gives the same scores. A hand-set score that disagrees with an answer (a beat b, but a is scored lower) is kept as set, and the variations between them are spread from one to the other. A variation with no answers yet isn't placed until it has one, with one exception: when the category holds a single dish and no answers place anything, one version is placed at 5.0 (the one that already has the best ranked score, else the lowest version), so adding a version doesn't take the dish's score away. Once anything in the category has a score, answers that never reach a scored variation (two variations compared only with each other) wait instead of being placed apart from the list, and a ranked score with no answers behind it (that 5.0, once a second dish joins) keeps that score until answers reach it. Versions of a dish are ranked in the same order as the cook's other dishes: ranking a new version asks about the dish's other ranked versions first (a binary search among them, then among the dishes between the two it landed between, `src/lib/compare.ts`), so it is always compared with another version and the 5.0 stand-in hands over to real answers. On the versions page the cook can compare two versions with posts. Once another of their dishes in the category has a score, both versions must have one (an unranked version is ranked against the other dishes first, on the rank page); while only this dish has scores there, one of the two must have one. So one answer between two versions never places a version among the other dishes (`pairRule` in `src/lib/versions.ts`). The history shows versions ranked best first once two have a score. The function writes `variation_scores.ranked_score`; the score shown is the manual score if set, else the ranked one, and a dish shows its best version's score (`dish_scores`).

The function needs the server-only environment variable `SUPABASE_SECRET_KEY` (Supabase: Project Settings > API Keys, a secret key) in Vercel, plus the project URL in `SUPABASE_URL` or `VITE_SUPABASE_URL`. Vercel's Supabase integration sets both `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (the function also accepts `SUPABASE_SERVICE_ROLE_KEY`). Never give the secret key a `VITE_` or `NEXT_PUBLIC_` name.

## End-to-end tests

`tests/e2e/` holds Playwright tests that drive the real app in Chromium: signing up and confirming the email, signing in by email and by username, posting dishes with a photo and ranking them, finding and following someone, and liking and commenting on their dish from the feed. Each test makes its own users with random usernames, so the tests run in parallel and can run again on the same stack.

They run against the local Supabase stack, which needs Docker. Start it with email confirmation on, run the tests, then stop it:

```sh
npx playwright install chromium   # once
SUPABASE_AUTH_EMAIL_ENABLE_CONFIRMATIONS=true npx supabase start -x realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
npm run test:e2e
npx supabase stop
```

`npm run test:e2e` reads the stack's URL and keys from `npx supabase status`, starts the app on http://127.0.0.1:5180 (its own port, so a running `npm run dev` doesn't get in the way) with the functions in `api/`, and reads confirmation emails from the stack's Mailpit. If the stack is already running with confirmation off, stop it and start it again as above. After a failure, `npx playwright show-report` opens the report with a trace of each failed test.

## Status

Being built task by task from the build sheet. See open pull requests for work in progress.
