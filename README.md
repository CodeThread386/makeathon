# P · Breadboard — the build, from parts to a running board — design reference

This is a design mockup created in a visual design tool, exported as a
standalone page. Treat it as a REFERENCE MOCKUP, not production code:
the markup and inline styles carry the design's precise values — colors,
font sizes, spacing, radii, shadows, layout — which an implementation
should replicate faithfully in its own components and styling system
rather than copy wholesale.

## Contents

- `P-Breadboard.dc.html` — the artboard (a Design Component: an `<x-dc>`
  template + a small logic class). The values to replicate live in its
  inline `style="…"` attributes and the `<helmet><style>` block.
- `assets/` — files uploaded to the design (images, fonts, media)
- `support.js`, `vendor/react*.js` — the runtime that renders the
  component in a browser; not part of the design.
- `register.html`, `portal.css` — the registration portal. `melonlusk.html`, `melonlusk.css` and
  `melonlusk*.js` — the admin console (see "Registration and admin" below).
- `privacy.html`, `terms.html` — the privacy policy and terms of service, served
  at `/privacy` and `/terms` and linked from the site's footer and the Google
  consent screen. `brand/` holds the consent-screen logo, the 1200×630 link-preview image
  (`og-image.png`, used by the Open Graph and Twitter tags in the page head) and the app icons
  (`apple-touch-icon.png`, `icon-192.png`, `icon-512.png`); all four are drawn from `favicon.svg`.
- `404.html` — the branded "not found" page. `server.js` serves it with a 404 status for unknown
  addresses, and Vercel uses a root `404.html` the same way.

## Look and feel

- The page's narrow layout (phones, tablets, portrait screens) is plain HTML below the `</x-dc>`
  template; its styles sit in the first `<style>` block of `P-Breadboard.dc.html`. The block headed
  **REFINEMENT LAYER** (right after it) holds the polish on top: frosted nav and skip button, 0.5px
  hairlines on 2x/3x screens (`--mk-hair`), balanced headings, press feedback, a menu with focus and
  scroll-lock handling, smooth FAQ panels, the captioned 2026 reel and `prefers-reduced-motion`
  handling. Remove that block to see the layout without it.
- **The phone hero** (HERO block, after the refinement layer) is one composition shown two ways: the
  logo and title as a centred lockup (the title is sized to its width by script), the board in a quiet
  stage with a soft glow and slow sonar rings, then two facts and one button. It is kept sparse on
  purpose: add to it only if something earns its place.
  - A phone with a GPU and no reduced-motion preference shows the **live 3D board** (`html.mk-ph3d`):
    the page's hero is cloned over the scene by `qPhBuild`, and the board follows the stage slot
    (`qSlotY`), so it never meets the title or the facts.
  - Every other phone gets a **turntable cut from that same scene**: 14 poses in `hero/` drawn on a
    canvas. Drag it (with inertia and a rubber band at the ends), tap it, use the arrow keys, or scroll
    past it. It loads the middle pose first and the rest after the page has loaded, and stays a still
    picture on a data-saver or 2G connection. A phone showing the live board downloads none of it.
  - The poses are generated, not drawn: with `npm start` running, `node scripts/hero-frames/capture.mjs <dir>`
    renders the live board at 25 angles and `python3 scripts/hero-frames/encode.py <dir> hero` writes the
    WebP files (the scripts list what they need). Redo this whenever the board's look changes.
- Rules the layout keeps: tap targets of at least 44px, no label under 10px on a phone, no hover
  state left lit after a tap (`@media (hover: none)`), and no extra 3D or heavy canvas work in the
  narrow layout beyond the hero (the live board on a GPU phone, the turntable elsewhere).
- A visitor whose system asks for reduced motion starts with the 3D scene's **Motion** switch off;
  the narrow layout stops its loops and rests the reel on its first photo.
- The six archive photos in `assets/` are about 1000px wide, so they look soft on 2x and 4K screens.
  Replace them with the originals (keep the file names, or update the six `<img>` tags in each
  layout) for a sharper result.

## Uploaded files

Images, fonts and media uploaded to the design are written once each under
`assets/` — 6 in this export — and the exported files refer to them there. A
reference a script puts together while the page runs (for example
`"/_blob/" + id`) is not rewritten and does not load from this folder.

## Viewing

Serve the folder (e.g. `python3 -m http.server`) and open `P-Breadboard.dc.html`;
some browsers block the scripts over file://.

## Run and deploy

- `npm ci`, then `npm run db:setup` once for a development database. It creates the `subscribers` table and applies everything in `db/migrations/` (the rate-limit table and the registration tables); it is safe to re-run.
- `npm start` serves the site, `/register`, `/melonlusk` and the API at http://localhost:8000. It reads `DATABASE_URL` and the mail settings below from `.env.local`, which `neon deploy` writes.
- Vercel: import the repo and add `DATABASE_URL` and the mail settings as server-side environment variables. `vercel.json` serves the page at `/`, the portal at `/register` and the dashboard at `/melonlusk`; each file in `api/` runs as a serverless function (`api/_lib/` is shared code, not a function). Before deploying, review and apply `db/migrations/001_subscription_rate_limits.sql`, `db/migrations/002_registration.sql` and `db/migrations/003_personal_email.sql` to the target database; `db/migrations/004_unstop_import.sql` too if you want the Unstop import (the Import page can also run it for you). Do not use a production connection for local development or preview deployments.

## Registration and admin

- **Register now** in the site's nav opens `/register`. It is open to undergraduate and postgraduate students of VIT and of any other college, and research scholars. A person signs in with their Google account (which also verifies their email), fills in their profile (VIT or external; student, professional or researcher; contact, education, VIT campus, registration number and hostel details, special requirements), then starts a team or joins one with its 6-character code or invite link. Teams have 3 to 5 members; the person who starts a team is its leader and can hand leadership to another member.
- The leader picks the track and one of its four problem statements (Open Innovation teams write their own), picks the components the team needs from a searchable parts list, and submits the solution (title, summary and an optional document link). Members see these read-only. The document is a link (Google Drive, OneDrive, Docs) rather than an upload, so no file storage is needed.
- Everything is stored in the Neon database: `participants`, `teams`, `team_members`, `submissions`, plus `email_codes`, `sessions` and `rate_limits` for sign-in, and (after migration 004) `unstop_registrations` and `admin_log`.
- **`/melonlusk` is the admin console**, laid out like a cloud console: a left menu (Overview, Participants, Teams, Import from Unstop, Needs attention, Submissions, Components, Notify list, Activity), a search box that finds any person or team, and a page per person and per team. Overview shows the numbers (each one links to the list behind it), what needs attention, registrations per day and recent activity. Admins can edit a participant, put them in or take them out of a team, change a team's name, track or leader, add members, create and delete teams, delete participants, and download any list as CSV; every change is written to the Activity log. Only the addresses in `ADMIN_EMAILS` (comma-separated) can open it; when it is unset the admins are the two addresses in `DEFAULT_ADMINS` in `api/_lib/event.js`. Admins sign in with Google. Admin sessions last 12 hours, participant sessions 30 days. The code is `melonlusk.js` (pages), `melonlusk-core.js` (helpers, the checks behind Needs attention), `melonlusk-import.js` and `melonlusk-sheet.js` (reads .csv and .xlsx in the browser); the server side is `api/admin.js` and `api/_lib/unstop.js`.
- **Importing from Unstop.** Download the registrations sheet from Unstop, open **Import from Unstop**, choose the file (.csv or .xlsx) and read the preview, which lists every row and what would happen to it; nothing changes until you press Import. People are matched by email (also against a participant's college or personal email), so importing the same or a newer sheet never adds anyone twice and never changes someone who is already registered; a repeated email inside the file is reported as a repeated row. Each Unstop team becomes a site team led by its Team Leader (a team that already exists, or whose member already has a team here, is reused, and a team never goes past 5). Working professionals are skipped. Unstop does not send date of birth, CGPA, year of study or hostel details, so imported people show as **Needs details** until they sign in with the same email and finish the form (`/register` opens on the profile step with the known fields filled in; the person page has an email, WhatsApp and copy-message reminder). The first time, press **Run setup** on the Import page: it applies `db/migrations/004_unstop_import.sql` (the same statements live in `api/_lib/schema.js`), which is safe to repeat. The sheet holds real phone numbers and emails: keep it outside the project folder (the site serves every file in the root, and `Regn_*` is git-ignored as a safety net) and delete it when finished.
- Event settings live in `api/_lib/event.js`: team size, tracks, campuses, and switches that close registration, the components form or submissions. Each track holds its problem statements as `{ id: 'FW-01', title, problem, brief }` (twenty in all, from `Makeathon27_Problem_Statements_v7`); `/register` lists the title and problem and shows the brief for the one a team picks, and teams can only pick ids listed there. The home page shows the same statements (the Problems link on desktop, a section on mobile) from a copy embedded in `P-Breadboard.dc.html`: after changing them in `event.js`, run `node scripts/problem-statements.mjs` to update that copy.
- **Parts list.** The Components step reads `hardware-components.csv` in the repo root (columns `Category`, `Component`, `Keywords`). Teams search it, filter by category and tap a part to add it, or add a part that is not listed by typing its name as a custom part; the saved list is `{ name, qty, notes }` per part, so `/melonlusk` totals line up across teams. To change the list, edit the CSV (one part per row, ASCII only, `Keywords` are extra words the search matches) and deploy; no code change is needed. Keep it free of stock counts: the file is served publicly. The source spreadsheets (`*.xlsx`) and the problem-statement document (`*.docx`) are git-ignored for the same reason, since the site serves every file in the repo root.

### Google sign-in

"Continue with Google" appears on `/register` and `/melonlusk` once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Any Google account can sign in (it is not limited to VIT accounts), and the email it returns is already verified by Google. A person who signs in with Google and later with an emailed code to the same address reaches the same registration.

1. In [Google Cloud console](https://console.cloud.google.com/), create a project and open **Google Auth Platform → Branding** (older consoles: **APIs & Services → OAuth consent screen**, user type **External**). Fill it in as below (the live site answers on `www.makeathon.in`; `makeathon.in` redirects there):

   | Field | Value |
   | --- | --- |
   | App name | `Makeathon 2027` (people see it as "Sign in to Makeathon 2027") |
   | User support email | an address you or a Google Group you manage receives |
   | App logo | `brand/google-consent-logo-120.png` (see the note below) |
   | Application home page | `https://www.makeathon.in/` |
   | Application privacy policy link | `https://www.makeathon.in/privacy` |
   | Application terms of service link | `https://www.makeathon.in/terms` |
   | Authorized domains | `makeathon.in` |
   | Developer contact information | your email |

   **Data access / scopes:** add nothing. The site asks only for `openid` and `email`, which are non-sensitive. **Audience:** publish the app (move it out of Testing), otherwise only listed test users can sign in.
2. **Clients → Create client → Web application** (older consoles: **Credentials → Create credentials → OAuth client ID**). Under **Authorized redirect URIs** add `https://www.makeathon.in/api/google`, `https://makeathon.in/api/google` and, for local runs, `http://localhost:8000/api/google`. The address must match the host people actually browse on, which is `www`.
3. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (Vercel environment variables, and `.env.local` locally).

**The logo and verification.** With only the basic scopes and no logo, a published app works for anyone without a Google review. Uploading a logo makes Google require brand verification before the logo is shown. For that review Google checks that you own the domain (add it as a property in [Google Search Console](https://search.google.com/search-console) and verify it with a DNS TXT record), that the home page describes Makeathon and links to the privacy policy (the site's footer has **Privacy** and **Terms** links), and that the policy describes how Google data is used (`privacy.html` section 04). Brand verification usually takes a few business days, so you can launch without the logo and add it afterwards.

Vercel preview deployments have their own URLs, which Google rejects unless each is registered; sign in there with an emailed code. If the site sits behind a proxy that changes the Host header, set `PUBLIC_URL` to the public origin.

### Email codes (optional)

Sign-in is Google-only by default. To also offer a 6-digit code by email, for people who do not want to use a Google account, set the SMTP variables below; the option appears on `/register` and `/melonlusk` as soon as `SMTP_HOST` is set, and disappears again if it is removed. Set these variables:

| Variable | Example |
| --- | --- |
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `465` (SSL) or `587` (STARTTLS) |
| `SMTP_USER` | the sending account, e.g. `makeathon@gmail.com` |
| `SMTP_PASS` | its password; for Gmail an [app password](https://myaccount.google.com/apppasswords), which needs 2-step verification on |
| `MAIL_FROM` | `Makeathon 2027 <makeathon@gmail.com>` (defaults to `SMTP_USER`) |

Without `SMTP_HOST` the email-code option is hidden. (The `/api/auth` endpoint still works in a local run, printing each code in the server console, which the tests use; a deployed site refuses to send codes.) Gmail allows about 500 messages a day; a transactional provider's SMTP (Brevo, Resend, Amazon SES) suits a larger event.

## Security and contributor checks

- Copy `.env.example` to `.env.local` and provide the Neon connection string locally. `.env*` files other than the example are ignored by Git.
- Subscription and registration requests use parameterized SQL and validate every field on the server. Shared database counters limit requests per client address (and, for sign-in codes, per email address) across serverless instances. The runtime database role needs `SELECT`, `INSERT`, `UPDATE` and `DELETE` on the registration tables and `SELECT`, `INSERT` and `UPDATE` on the rate-limit tables.
- Sign-in codes and session tokens are stored only as SHA-256 hashes. A code expires after 10 minutes or 5 wrong guesses. Google sign-in uses the authorization-code flow with PKCE and a `state` check, runs entirely on the server (no Google script on our pages), and only accepts addresses Google reports as verified. The session cookie is `HttpOnly`, `SameSite=Lax` and, when deployed, `Secure`; state-changing requests from another site are refused.
- `npm run db:setup` is an explicit schema setup command. Production schema changes must be reviewed and applied manually; deployments do not run migrations.
- GitHub Actions runs syntax checks and npm audit on pull requests to `main` and pushes to `main`. No test, lint, or build scripts currently exist, so those are reported as not configured.
- CodeRabbit configuration is included in `.coderabbit.yaml`. A repository owner must install/authorize the CodeRabbit GitHub App for reviews to run; configuration alone does not enable the integration. Keep human review required for security-sensitive changes.
