# Accounts — the onboarding / identity layer

The Hit Factory is a fully static, $0, client-only app — no server, no API routes.
The identity layer keeps that promise: **accounts are local-first**. A profile is a
small record in this browser's localStorage (`hermes.profile.v1`), created on your
first visit. Nothing is sent anywhere.

## What it does

- **No gate on a first visit** — a new visitor is signed in as a guest and lands on
  the song form. They can add an artist name later from the account menu.
- **Welcome gate** (`components/auth/WelcomeGate.tsx`) — shown after signing out. It
  lists everyone with songs saved in this browser (`lib/hermes/accounts.ts`), found by
  the profiles remembered in `hermes.profiles.v1` and by the vaults themselves, so songs
  left behind before profiles were remembered come back too. One tap returns to them.
  Anyone using this browser can do that: these are local profiles, not passwords.
- **Local-first profiles** (`lib/hermes/identity.ts`) — guest (optional name),
  dev, or (future) oauth. Sign-out steps out of the profile but **never touches the
  vault** — songs, albums, taste, and avoid-words stay on the device.
- **Honesty rule** — OAuth buttons render only when a provider is actually
  configured at build time. Until then the gate says plainly: "Google & GitHub
  sign-in are coming — accounts are local-first today." No dead buttons, no fake
  flows.

## The developer door

**Dev/local builds only — it does not exist on the production deploy.** On a
non-production build (`npm run web:dev`, `NODE_ENV=development`), visit
`/hermes?dev=1` once and a quiet **Developer entry →** link appears at the foot of
the welcome gate (the visit persists `hermes.devDoor.v1` so the door stays open in
that browser). One click signs in a `dev` profile — no typing, for testing; it
shows a small `dev` badge in the header.

On the **production static export** (Cloudflare Pages runs `next build`,
`NODE_ENV=production`) the door is compiled out: `isDevBuild()` is false, so
`isDevEntryAllowed()` returns false and `?dev=1` is inert — even a browser carrying
a stale `hermes.devDoor.v1` flag from a prior dev build cannot reopen it. This
keeps `…pages.dev/hermes?dev=1` from ever being a public backdoor. If you *want*
the door on a specific hosted preview, build that deploy with
`NEXT_PUBLIC_DEV_DOOR=1` (an explicit, per-build opt-in).

## What the founder must provide to light up Google/GitHub

Real OAuth needs a token exchange that a static export cannot do itself (the
client secret must live server-side). To activate the buttons:

1. **Pick where the exchange runs** (the open decision):
   - a hosted auth service (Supabase Auth, Auth0, Clerk — free tiers exist), or
   - Cloudflare Pages Functions beside the static site (a tiny `/auth/callback`
     function holds the secret and finishes the exchange).
2. **Create the OAuth apps** — a Google Cloud OAuth client + a GitHub OAuth app,
   with the redirect URL pointing at the choice above.
3. **Expose client-safe config at build time** — `NEXT_PUBLIC_AUTH_GOOGLE=1` /
   `NEXT_PUBLIC_AUTH_GITHUB=1` (plus the client IDs / auth-service URL as further
   `NEXT_PUBLIC_` vars when the flow is implemented).
4. **Implement `beginOAuth()`** in `lib/hermes/identity.ts` — today it throws a
   clear "not configured" error; that seam is where the redirect to the
   provider's authorize URL goes.

Once configured, the gate renders the provider buttons automatically
(`authProviders()` reads the flags).

## Supabase setup — the founder's 5-minute checklist (chosen 2026-07-03)

The founder picked **Supabase** for real accounts + server-side "saved" brains
(one service gives both auth and a Postgres DB — see the `/goal` entry in
`IDEAS.md`). Everything on the code side that's safe to build blind is already in:
the config seam `lib/hermes/cloudBrain.ts` (`cloudConfig()` / `cloudEnabled()`,
unit-tested) reads the two client-safe vars below and stays a graceful no-op until
they're set. The live auth + sync wiring is intentionally **not** merged blind — it
needs a real project to test the OAuth redirect + RLS against. Here's your part:

1. **Create a free Supabase project** (supabase.com → New project). Copy two values
   from Project Settings → API:
   - the **Project URL** (`https://<ref>.supabase.co`)
   - the **anon / public** key (the *publishable* one — **never** the `service_role`
     secret key; that must never touch the client).
2. **Enable Google sign-in** (Authentication → Providers → Google): create a Google
   Cloud OAuth client, set the authorized redirect URI to the one Supabase shows on
   that screen (`https://<ref>.supabase.co/auth/v1/callback`), and paste the Google
   client ID + secret into Supabase. (Add `wifi-dj-meme.pages.dev` to the allowed
   redirect URLs under Authentication → URL Configuration.)
3. **Create the brain table** (SQL editor) — one row per user holds their exported
   Brain Pack JSON, guarded by RLS so a user can only read/write their own row:
   ```sql
   create table public.brains (
     user_id uuid primary key references auth.users(id) on delete cascade,
     pack jsonb not null,
     updated_at timestamptz not null default now()
   );
   alter table public.brains enable row level security;
   create policy "own brain" on public.brains
     for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
   ```
4. **Hand me the two client-safe values** — I set them as build-time vars
   (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) plus
   `NEXT_PUBLIC_AUTH_GOOGLE=1`, then wire + test `beginOAuth()` (Supabase OAuth
   redirect) and a sync layer that pushes/pulls the Brain Pack (`exportBrain`/
   `importBrain`) to the `brains` table on sign-in and on save. The Brain Pack format
   already exists (#171), so "saved server-side, restored on any device" becomes a
   thin layer over it — not a rewrite.

Why not just build it now: OAuth redirect flows and RLS policies can't be verified
without a live project + registered redirect URI, and shipping unverified auth is the
one place "looks done" is worse than "honestly not yet." The moment you finish steps
1–3, step 4 is a small, testable PR.

### Live project status (verified 2026-07-03)

The founder connected a Supabase project (`lgpoifxuhmmmllkdjkgn`) and provided the
**publishable** key (`sb_publishable_…` — the client-safe one; RLS is the guard). A
live connection check against `…/auth/v1/settings` + `…/rest/v1/brains` confirmed:

- ✅ **Key + URL work** — the project is reachable and the config seam
  (`cloudBrain.ts` `cloudConfig()`) accepts the key.
- ⚠️ **Google sign-in is OFF** — only `email` auth is enabled today. Enable Google
  (Authentication → Providers) to match the Suno-style sign-in the mockups show, *or*
  we start with email sign-in (already on — no extra provider setup, but new signups
  need email confirmation unless you flip Authentication → mailer autoconfirm on).
- ⚠️ **The `brains` table does not exist yet** — cloud save needs the table + RLS from
  the SQL block above. The publishable key can't create tables (DDL needs the SQL
  editor or the MCP authenticated in your terminal), so this is a founder step.

**Remaining to light up "logged in + cloud save":** (a) enable Google *or* confirm
email is fine; (b) run the `brains` table SQL. Then the auth + Brain-Pack sync PR is
built + tested against the live project. Local dev reads the URL + key from a
gitignored `.env.local`; production reads them from Cloudflare Pages env vars
(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`).

**Self-check the remaining steps:** run `hermes cloud-check` (or
`node studio/cloud-check.mjs`) — a read-only diagnostic that reads `.env.local`, hits
the live project, and prints a ✅/⬜ checklist of what's done vs. the remaining founder
steps. No writes, no account creation, publishable key only. When it prints "🟢 Ready",
the auth + Brain-Pack sync wiring PR can land and be tested against the live project
(this is the "small, testable PR" gate — see the "Why not just build it now" note above).

## Per-account memory layer (shipped — the local path)

**Each signed-in profile has its own saved vault + memory layer.** `lib/hermes/storage.ts`
namespaces every durable key (`hermes.vault.v1`, `…albums…`, `…taste…`, `…bannedWords…`,
`…artistAlias…`, `…favorites…`, `…songNotes…`, `…recentlyViewed…`, each with its `.bak`
mirror) by the active profile id (`<key>::<profileId>`). This is done **without any
migration**: the first profile to touch storage "adopts" the existing un-namespaced keys
and keeps using them verbatim (tracked by `hermes.primaryProfile.v1`), so every existing
user's catalog is untouched — namespacing only activates for a genuinely different profile.
Isolation + the untouched-primary guarantee are unit-tested (`perAccountVault.test.ts`), and
the whole existing storage suite passes unchanged, which is the proof that no existing data
moved. The `hermes.scribeTourSeen.v1` UI hint stays browser-global (not per-account).

This delivers the local half of the `/goal`'s "their account… information saved… their own
memory layer." The **multi-account switcher** (roadmap 3.12) re-selects a saved local account from the gate
or the account menu. The remaining refinement is **optional cloud sync** (the Supabase `brains` table above), which layers on top of this per-account
layer rather than replacing it.
