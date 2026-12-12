# Sharpen

Hockey team schedules, lineups, ice times and duties in Discord, with Stride for players, Rally for captains and assistant captains, Grind for sharpening and Front Office for administration.

Open [Stride](https://stride.sharpen.here/), [Rally](https://rally.sharpen.here/), [Grind](https://grind.sharpen.here/) or [Front Office](https://frontoffice.sharpen.here/). Read the [guides](https://docs.sharpen.here/). [Emoji gallery](https://sharpen.here/emojis), [Terms](https://sharpen.here/terms), and [Privacy](https://sharpen.here/privacy) are public.

The emoji gallery includes service icons, ring photos, hollow sizes, jersey numbers, and team logos as they are added. Search or filter the collection, download PNGs (GIFs for animated emojis), or copy a registered emoji for Discord. New application emojis appear automatically; local assets are discovered during builds.

Discord commands: `/profile`, `/sharpen`, `/team` and `/rules`. Settings and administration are on the dashboard.

## Booking a sharpening

`/sharpen` opens a private Discord form for the date, time in this server’s time zone, game or class, slots, and announcement timing. The form uses the server’s configured limits and announcement lead time. Nothing is posted until the form is submitted. The full command also works:

```text
/sharpen date:2027-01-08 time:18:00 description:Friday game slots:5
```

Server managers choose a time zone in **Settings → Bookings** on the dashboard. Servers start in **America/Los_Angeles**. Discord displays appointments in each viewer’s local time. Each reservation receives the earliest available slot, using the configured slot duration. Cancelling frees that exact slot; other appointments stay put.

The session post contains **Reserve Slot**, **Cancel Reservation**, and **Manage Session** buttons. Reserve Slot opens a native Discord modal with the hollows enabled for booking. Submitting the modal reserves one slot. Only the person who booked can cancel their reservation. The creator, server managers, and configured operators can cancel a session; only managers and operators can mark a sharpening complete.

Booking deadlines, cancellation deadlines, and slot duration are configurable. Completed sharpenings cannot be cancelled.

## Profiles and teams

`/profile` opens your private profile card. **Register** and **Edit Profile** save your name, team, jersey number, and preferred hollow. Registration is required before the first reservation or hollow request. `/profile` shows the member's reservations, past hollows, and completed sharpenings. Profiles are created automatically for non-bot server members; membership sync runs every six hours. **Open Profile** opens the private profile editor and history in a Discord Activity. The Activity starts on your own profile for every role; operators can navigate to Dashboard. Web profile sign-in starts automatically and reuses existing Discord authorization. My Profile shows a single **Hollow** with its ring image. **Change hollow** saves the player’s preference and shows a ten-pass warning when the next sharpening changes the cut. The operator dashboard stays restricted to server managers and the configured operator role.

Operators configure Teams independently through **Teams** in their profile controls or the portal. Each team can map to a Discord role and have a logo emoji. The matching role suggests the team during registration; members can confirm it or enter a different team. Confirmed names and teams stay separate from Discord display names and roles. Operators can upload or replace a logo in the team editor. Each uploaded image has its own Discord emoji, so it can appear on player profiles, in Discord, and on printed team labels. Jersey numbers use the ten `number_0`–`number_9` emojis.

Bookings confirm the hollow currently on the skates when it is unknown. Members can confirm the requested cut, select the ring already on their skates, or choose “I don’t know.” A different or unknown cut opens a confirmation with the 10-pass requirement and a heads-up that the sharpening may take longer and will be done last. Going back creates no reservation. Confirmed hollow changes appear after standard bookings and default to ten passes per blade when completed.

## Skate labels

The operator portal manages QR labels separately from profiles. Generate and print unassigned batches, then scan a sticker to link it to a player. A profile can have separate left- and right-skate labels. Codes can be reassigned or permanently revoked without changing sharpening history.

Open **Scan** (Grind at `/apps/sharpening`) and choose an upcoming event or **Walk-in** before starting the camera. The choice applies to every scan, image, typed code, and keyboard lookup in that run. **Options → Change** starts a different run. The phone’s built-in camera opens the same sheet from a skate label and can resume the current operator’s run for that server. Labels use `https://sharpen.here/s/<code>` with twelve random Crockford Base32 characters.

The sheet identifies the player by jersey number and shows the ring, hollow type, and passes per blade. An event uses its matching reservation. A walk-in or ad-hoc job uses the player’s preferred hollow. Operators can confirm both current and preferred hollows inline. A hollow change requires at least ten passes per blade. Recording work counts two skates and updates ring usage. An unreserved event sharpening adds work to the roster without taking a reservation slot. Dismissing or completing the sheet rearms the camera. A repeat scan identifies work already recorded for that event.

Choosing an event in scanner setup shows its reservations immediately. Tap a reservation there, in **Event view**, or in an expanded session to open the same player sheet as a QR scan. The sheet uses the selected event and returns to its roster after saving or dismissal.

Bulk printing defaults to a **1¼″ square** QR label. After linking a registered player, **2¼″ × 1¼″** name/number labels become available; adding a team logo enables **2¾″ × 1¼″** team labels with a complementary team accent on the dark background. All designs also offer 1″ and 1½″ heights. SVG downloads preserve the physical dimensions, embedded jersey font, logo, and QR quiet zone. Print at actual size.

## Scheduling

**Repeat** supports daily, weekly, monthly, and yearly sessions with a custom interval. Weekly schedules can use several weekdays. Monthly schedules can use a calendar date or a weekday’s position in the month. End the series after a count, on a date, or leave it open. Each server chooses its IANA time zone in **Settings → Bookings**. New sessions and repeat rules use that zone. Existing sessions retain their instants and existing series keep their original zone. The default is America/Los_Angeles. Dates that do not exist in a month and recurring times with no unique local instant are skipped. Cancelling a repeating session offers **This session** and **This and all following sessions**.

The dashboard supports single sessions, recurring series, and importing a game schedule. Each server can choose its announcement channel in **Settings → Announcements**. `/sharpen` uses that channel, with an optional `channel` override. `/sharpen channel:#ice-time` opens the private session form with a destination selected. The web scheduler also includes a channel picker. Pending posts and retries survive restarts.

The slash command can also schedule an announcement:

```text
/sharpen date:2027-01-08 time:18:00 description:Friday game slots:5 post_days_before:3
```

When using the full command, omitting `post_days_before` posts immediately. A lead time of zero also posts immediately. If the chosen announcement time is already past, the announcement queues immediately. At the scheduled game time the session becomes **Complete**. The public Discord post closes reservations and removes the booking controls. Operators can still confirm actual work on the saved roster. Sessions that have already started are never announced late.

## Hollows and requests

The catalogue supports Sparx’s [radius-ring variants](https://sparxhockey.com/products/1-2-radius-ring) and [FIRE-ring variants](https://sparxhockey.com/products/3-8-fire-ring):

- Radius: 1/4″, 5/16″, 3/8″, 7/16″, 1/2″, 9/16″, 5/8″, 11/16″, 3/4″, 13/16″, 7/8″, 15/16″, 1″, 1-1/8″, 1-1/4″, 1-1/2″, 1-3/4″.
- FIRE: 3/8″, 1/2″, 5/8″, 3/4″.

FLAT is a preparation ring and is excluded from finishing-hollow bookings. Ring thumbnails come from Sparx’s product images and include the original FIRE branding. This service is independent of Sparx Hockey.

The pinned service panel lists each available hollow on its own line with ring-type and size emojis, **Request a Hollow**, **Browse Hollows**, and **My Requests**. The bot needs Pin Messages permission. **Request a Hollow** opens the private request form anytime. Each member has one request per hollow; resubmitting updates their note. Members can browse and withdraw their own requests. Operators review requests by hollow with pagination. Requests do not reserve appointments or change inventory.

The pinned panel shows available hollows. **Browse Hollows** opens a private illustrated catalogue: common hollows first, then other radius and FIRE choices. Each hollow has a miniature ring image, availability, and a position on Sparx’s bite/glide chart. FIRE entries show Sparx’s equivalent radius feel for bite and glide. Operators use **Available Hollows**, **Hollow Requests**, and **Log Sharpening** in the native ring controls and settings. Availability and recorded usage are also accessible in the dashboard.

When a common radius hollow is unavailable and its FIRE equivalent is available, Common Hollows shows the FIRE variant instead. The radius variant remains in Other Radius, and each hollow appears only once.

The hollow screen leads with the rings you own. Availability controls group Sparx’s [six most popular hollows](https://help.sparxhockey.com/en-US/which-grinding-ring-is-right-for-me-469519) first; other radius and FIRE hollows stay collapsed.

Ring life uses a **320-cycle budget**, derived from the Sparx 3 manual’s maintenance figures: four Radius or FIRE rings equal 1,280 cycles. A cycle goes out and back along one blade. Four cycles per blade consume eight per pair, giving an estimated 40 pairs per fresh ring. Actual cycle counts can be entered when completing a booking or logging manual work; the default is configurable. See the [Sparx 3 manual](https://cdn.shopify.com/s/files/1/0932/7770/files/Sparx_2025_ES300_Manual_Final_082825.pdf?v=1756397333), pages 16 and 27.

Each completed reservation counts two skates. Operators confirm the actual hollow, passes per blade, and an optional note through Discord or the web app. The original requested hollow is preserved; actual work drives usage and completion statistics. Choosing “Not sharpened” records the outcome without consuming ring life. Confirmations record the operator and time and apply exactly once. Reservations and cancellations consume no ring life. **Replace ring** resets the ring counters, archives its usage, and preserves lifetime statistics. **Set remaining** reconciles an already-used ring. An empty ring is omitted from new booking choices until replaced or reconciled. Remaining life is a manual estimate; the bot does not read the sharpener or the ring’s microchip.

## Permissions and dashboard

Sharpen can be installed in multiple servers. The dashboard’s server selector lists the servers you can operate, and current Discord roles are checked for every request. Reservations, people, requests, schedules, and settings are separate for each server.

Each server can use its own equipment or share another server’s ring inventory and remaining life. Managers must manage both servers to connect them, on the dashboard. Shared usage and replacements update every connected server. Leaving a shared pool for **Own equipment** requires confirmation and permanently disables sharing for that server. The shared pool retains its history and counts. The departing server recovers its private inventory when available, or starts with an empty one.

Server managers can allow all members to create sessions or restrict creation to an organizer role on the dashboard. An independent operator role controls equipment, scheduling, and dashboard access. Only server managers may change permission settings.

**Who can reserve** can restrict bookings to a role permanently. Priority access is a separate setting. Members can still cancel their existing reservations after losing the booking role.

Discord and the web dashboard control the same saved data. The dashboard holds the settings for access roles, booking rules, announcements (including a channel picker), and ring defaults. **Manage Rings** opens illustrated controls for usage, remaining life, replacement, and availability. **Log Sharpening** opens a private usage form. **Statistics** gives operators private cards with overview, hollow, and member views. The pinned panel’s **View Sessions** button lists upcoming sessions in that channel.

Set `priority_role` and `public_at` together on a session to offer early access to a team. Other members can reserve after `public_at`; confirmed reservations are never displaced. A default priority role can be configured. Priority is checked again when the booking modal is submitted.

The dashboard uses Discord OAuth with S256 PKCE, signed secure cookies, guild membership checks, and CSRF protection. It shows reservation and cancellation totals, completed sharpenings, usage by hollow, statistics by person, requested hollows, and scheduled posts. Statistics are cumulative. Person totals can be exported as CSV.

On phones, a tab bar holds the top destinations and **More** holds the rest, server switching, and account actions. Desktop operators get a grouped sidebar. The browser and Discord Activity open the full dashboard for operators and server managers. Other members see only My Profile, including when opening an operator or label link. The Activity automatically uses its launch server. Operators can open My Profile from the dashboard. In the Activity the live camera opens in the phone browser, and Event view works inside Discord. Activity sign-in uses the official Embedded App SDK and S256 PKCE; session tokens stay in memory. Current server permissions apply in both interfaces. Discord requires the application’s Activity to be enabled and mapped to this website; unverified Activity access follows Discord’s developer and tester restrictions.

## Implementation

The browser and Activity share a React and TypeScript client built with Vite, TanStack Router, TanStack Query, and Base UI. The Worker uses Discord.js builders, native Discord HTTP interactions, and a SQLite-backed Durable Object per Discord server. Reservations, usage, requests, and schedules share one transactional store per server. No Gateway connection or privileged message-content intent is needed.

Discord messages and confirmations are delivered from a persistent queue. Capacity checks, booking, cancellation, and completion happen in transactions before confirmation. Public posts are updated serially, with persisted retry times for rate limits and failures.

Session posts, service panels, and confirmations use Discord Components V2: accent containers, formatted text, ring thumbnails, galleries, and embedded controls. Reservation confirmations include the exact appointment time, chosen hollow, and private cancellation button. Public browsing buttons never replace the shared announcement; catalogue navigation stays in the member’s private reply. Native Discord timestamps adapt to the reader’s timezone.

Errors and empty states use the same card layouts with recovery actions. Upcoming sessions have a native session chooser. Statistics include Discord’s member picker. Management menus show member names and hollows, cancellation confirmations offer **Keep Session**, and cancelled reservations can be booked again from the confirmation.

Use Node 24.22 or newer in the 24.x series (`.nvmrc`), or Node 26.12 or newer in the 26.x series. The package scripts cover environment preparation, command registration, local development, lint, types, runtime tests, browser checks, build, and deployment. Deployment uploads `.env` values as Worker secrets without printing them. `.env` is ignored by Git.

Required connection values are `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, and `DISCORD_BOT_TOKEN`. Environment preparation generates `SESSION_SECRET` locally. The Discord application needs the deployed `/interactions` URL and `/auth/callback` redirect URL.

## Adding a league source

A source is one folder under `src/team/league/sources/<id>/` that implements `LeagueSource` (`src/team/league/source.ts`). Nothing outside that folder names it.

1. Describe it in `LEAGUE_SOURCES` in `src/team/league/sources.ts`: hosts, politeness limits, scopes, capabilities and `botLine`.
2. Give it a display name in `LEAGUE_SOURCE_NAMES` in `src/copy.ts`.
3. Put its bot line on `web/bot.html`, word for word.
4. Export its runtime from the folder and add it to `SOURCE_RUNTIMES` in `src/team/league/sources/runtimes.ts`.
5. Add fixtures under `test/fixtures/<id>/` and an entry for it in `FIXTURES` in `test/league-source-contract.test.ts`. The suite runs against every registered source.
6. Run `node scripts/check-league-sources.mjs` and the contract suite.

The guard fails when a source folder is not listed, a listed source has no name or runtime, a bot line is missing from the bot page, or a file outside the folder names the source.

## Adding a rulebook

A rulebook is one entry in the registry in `src/team/rules/books/books.ts`, with its revision files beside it. Shared code reads books through the registry.

1. Add the id to `BOOK_IDS` in `src/team/rules/books/books.ts` and add a `BOOKS` entry with `kind`, `extends`, `name`, `ruleFormat`, `links` and `leagueDecides`. `ruleFormat` is the pattern each claim's `rule` must match in full. Set `name` from `RULEBOOK_NAMES` in `src/copy.ts`, adding the name there.
2. Add one revision file per edition and revision at `src/team/rules/books/<id>/<edition>-r<n>.json`, for example `src/team/rules/books/usah/2025-29-r1.json`. Copy the top-level fields of that file: `schemaVersion`, `edition`, `revision`, `effectiveFrom`, `reviewBy` and `documents`.
3. Claim all 25 keys in `VALUE_KEYS` (`src/team/rules/values.ts`) under `claims`. Each claim is a `value`, an `inherit` or an `unset`.
4. Add the file to the imports and the `files` list in `test/rulebook-files.test.ts`.
5. Run `npx vitest run test/rulebook-files.test.ts test/rulebooks-data.test.ts`. The first file checks every revision file against the validator. The second checks the registry.

No rulebook is on by default. An administrator enables one per server.

## Continuous integration

`.github/workflows/check.yml` runs on every pull request as parallel jobs: static checks, the build, the full test suite in shards (merged for the whole-suite Discord message rules), a focused run with both optional modules broken, and browser checks in groups against a local preview. Documentation-only pull requests skip the build, runtime tests and browser checks. Changes under the source, web, public, test or scripts directories always run them. The `check` job needs every other job and is the one required status check.

`.github/workflows/deploy.yml` runs the same checks on each push to `main`, then deploys with `npm run deploy` in the `production` environment, whose secrets it uses, and waits until `/health` reports the deployed commit. A push deploys only if its commit is newer than the live one, so it never rolls the site back; if the live commit cannot be compared, only the head of `main` deploys. Running it by hand with a commit of `main` that passed `check` redeploys that commit; this works for commits from the pipeline's introduction onward.

To add a job, add it to `check.yml`, start it with `actions/checkout` (with `persist-credentials: false`) and `./.github/actions/setup` (Node, cached install, client bundle; `playwright: "true"` adds Chromium), give it `permissions`, `timeout-minutes` and, if it should skip docs-only changes, `needs: changes` with `if: needs.changes.outputs.code == 'true'`. Then add it to the `needs` of the `check` job. A new browser check script in `test:browser` runs in the `rest` group without changes to the workflow.
