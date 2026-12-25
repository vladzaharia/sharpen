# Sharpen

Manage games, lineups, ice times and skate sharpening for a Discord server.

- Players use [Stride](https://stride.sharpen.here/) to answer for games, check duties and book a sharpening.
- Captains and Alternates use [Rally](https://rally.sharpen.here/) to manage attendance, lineups and team events.
- Sharpeners and administrators use [Grind](https://grind.sharpen.here/) to scan labels, work through reservations and record Walk-ins.
- Managers and administrators use [Front Office](https://frontoffice.sharpen.here/) to run teams, schedules and server settings.

[Sign in](https://guides.sharpen.here/start/sign-in) with your club’s Discord account the first time. To add another method, open **Settings → Sign-in methods** in Stride or Rally. See [Account and privacy](https://guides.sharpen.here/start/account) to block someone, report a problem or sign out.

In a browser, choose the app icon at the top left to open **Switch apps**. Choose the server name to switch clubs. In the installed apps, the logo takes you home. Switch clubs using the club selector in Stride or the team name in Rally.

In Front Office, look for **Server**, **Teams**, **Sharpening** and **Ice times** at the top on desktop or along the bottom on phones. Your roles and enabled modules determine which menus appear.

[Install Stride or Rally](https://guides.sharpen.here/start/apps#add-an-app-to-your-phone) through TestFlight on iPhone or iPad. On Android, use your Google Play invitation if you have one, or [get the APK or F-Droid link](https://vladzaharia.github.io/sharpen/).

[Guides](https://guides.sharpen.here/) · [Emoji gallery](https://sharpen.here/emojis) · [Terms](https://sharpen.here/terms) · [Privacy](https://sharpen.here/privacy)

## Games and ice times

In Discord, open `/team` or answer **In**, **Maybe** or **Out** on the game card. **Announcements & events** opens a private view for team members. Captains and Alternates can post announcements there or in Rally. Answer separately for a gathering, even when it follows the game.

In Stride and Rally, open **Calendar** for games, practices and gatherings. With ice times enabled, choose **All events** to find Stick and Puck and Drop-In sessions. Your picks appear in **My plans**. Reserve your place with the rink separately.

On your phone, [sync a calendar](https://guides.sharpen.here/player/app#phone-calendar) in one app per destination. For [game day](https://guides.sharpen.here/start/game-day), choose **Follow trip** in Stride for departure and dressing times. Captains and Alternates can also choose **Follow team** in Rally for replies, goalie coverage, roll call and wrap-up. [Widgets and shortcuts](https://guides.sharpen.here/start/shortcuts) show the next game and open common tasks.

## Profiles and teams

Open `/profile` in Discord to register, edit your profile or review reservations. Register before booking a sharpening or requesting a hollow. In Stride, check **My profile → My skates**. When the last known cut matches your preference, they appear together under **On skates & preferred**.

In Front Office, open **Server** → **People** for member profiles. Sharpeners without a **Server** menu use **Sharpening** → **People**.

Open **Teams** → **Team list** to link Discord roles and channels or upload a team logo. Administrators [assign individual team ranks](https://guides.sharpen.here/admin/teams#ranks) and enable rulebooks. Players can look up a rule with `/rules` in Discord.

## Booking a sharpening

- In [Discord](https://guides.sharpen.here/player/sharpening#in-discord), choose **Reserve slot** on the session post. Select a hollow. If asked for **Hollow on your skates**, choose the current cut, **Same as requested** or **I don’t know**. Choose **Submit** and, if asked, **Confirm reservation**.
- In [Stride](https://guides.sharpen.here/player/sharpening#in-stride), open **Sharpening** and choose **Reserve** under **Sessions**. Check the requested cut and the hollow on your skates, then choose **Confirm reservation**. To change a booking, choose **Change**, then **Save changes**.

Check the arrival time on your reservation. Stride shows rink time first and adds device time when the offsets differ. For a hollow change, arrive at the session start. The Sharpener works on these pairs last and uses at least 10 passes per blade.

Cancelling before the deadline frees that slot and leaves other bookings in place. Players can still cancel their own reservation if they lose the booking role.

## Skate labels

In Front Office, open **Sharpening** → **Labels** to create a batch, assign codes or revoke a lost label. Print at actual size. A batch uses 1¼″ square QR labels. For individual labels, choose **QR**, **Player** or **Team logo** and a height of 1″, 1¼″ or 1½″. **Download SVG** preserves the print dimensions.

In Grind, check the session on **Bench**, then choose a reservation or **Scan label**. For an extra pair, choose **Walk-in**. Keep the session selected or choose **No session** for a separate visit. If the camera is unavailable, choose **Enter code**.

## Scheduling

In Front Office, open **Sharpening** → **Sessions** to schedule a session, repeat it or import dates. If you only have scheduling access, **Sessions** opens directly. Choose **Repeat** for a daily, weekly, monthly or yearly series. Set **Ends** to a date, a session count or **Never**.

In Discord, `/sharpen` opens the private scheduling form. Use `/sharpen channel:#ice-time` to preselect a channel. You can also enter the details in one command. This example opens five slots and posts the announcement three days before the session.

```text
/sharpen date:2027-01-08 time:18:00 description:Friday game slots:5 post_days_before:3
```

With the full command, leaving out `post_days_before` or setting it to zero posts immediately.

Administrators set **Club time** under **Server → Settings → Time zone**. The default is America/Los_Angeles. Existing series keep their original zone. A repeat skips dates that don’t exist and local times that occur twice or never occur.

Managers and administrators can schedule sessions. Administrators can also grant access to Organizers or every member. Without an Organizers role, Sharpeners can schedule too. Before the session starts, its creator, a Sharpener or an administrator can cancel it.

**Can reserve** limits who can book. **Priority booking** lets a role book early. Choose the role and when booking opens to other eligible players.

## Hollows and requests

The catalogue supports Sparx’s [radius-ring variants](https://sparxhockey.com/products/1-2-radius-ring) and [FIRE-ring variants](https://sparxhockey.com/products/3-8-fire-ring).

- **Radius** sizes include 1/4″, 5/16″, 3/8″, 7/16″, 1/2″, 9/16″, 5/8″, 11/16″, 3/4″, 13/16″, 7/8″, 15/16″, 1″, 1-1/8″, 1-1/4″, 1-1/2″, 1-3/4″.
- **FIRE** sizes include 3/8″, 1/2″, 5/8″, 3/4″.

FLAT is a preparation ring and is excluded from finishing-hollow bookings. Ring thumbnails come from Sparx’s product images and include the original FIRE branding. This service is independent of Sparx Hockey.

On the Discord booking panel, choose **Browse hollows** to compare bite and glide. **Request a hollow** sends a request to the Sharpeners. Use **My requests** to review or withdraw it.

In Front Office, Sharpeners open **Sharpening** to review **Requests** or manage availability under **Hollows**. Fulfilling a request leaves availability and reservations unchanged.

## Recording work

Sharpeners and administrators record the actual hollow and passes per blade in Grind or Discord. Each pass on one blade uses one cycle. Four passes per blade use eight cycles per pair. Reservations, cancellations and **Not sharpened** use none. **Record usage** is for completed work you haven’t logged elsewhere.

In Front Office, open **Sharpening** → **Reports**. Choose **By hollow** or **By person**, then **Export CSV**.

Each new ring starts at 320 cycles. **Set remaining** corrects the estimate for the installed ring. **Replace ring** starts a new count and keeps the previous ring’s history. See the [Sparx 3 manual](https://cdn.shopify.com/s/files/1/0932/7770/files/Sparx_2025_ES300_Manual_Final_082825.pdf?v=1756397333), pages 16 and 27.

## Front Office permissions

Front Office checks each server’s Discord permissions and roles. **Administrator** or **Manage Server**, or a role chosen under Administrators, gives full access. Managers can set team defaults and map the Captains and Alternates roles. Administrators control modules, individual team ranks, team-specific message schedules and the Managers, Organizers and Sharpeners roles. Sharpeners can manage equipment and reservations. Scheduling access alone lets an Organizer create sessions.

To share equipment, you need administrator access on both servers. Shared usage and replacements update every connected server. Returning to **Own equipment** permanently ends sharing for that server. The pool keeps its history.

## Implementation

The browser and Activity share a React and TypeScript client built with Vite, TanStack Router, TanStack Query, and Base UI. The Worker uses Discord.js builders, native Discord HTTP interactions, and a SQLite-backed Durable Object per Discord server. Reservations, usage, requests, and schedules share one transactional store per server. No Gateway connection or privileged message-content intent is needed.

The apps share [SharpenUI](https://guides.sharpen.here/development/sharpen-ui) for navigation, forms, dialogs and feedback. The guide pairs live React examples with TypeScript source and an API reference. Download the [Vite starter](https://guides.sharpen.here/development/sharpen-ui-starter.zip) to run the examples or the [package](https://guides.sharpen.here/development/sharpen-ui.tgz) for an existing React app. See [SharpenUI usage](packages/ui/AGENTS.md) for component and accessibility conventions.

Discord messages and confirmations are delivered from a persistent queue. Capacity checks, booking, cancellation, and completion happen in transactions before confirmation. Public posts are updated serially, with persisted retry times for rate limits and failures.

Session posts, booking panels and private confirmations use Discord Components V2. A player can browse hollows and manage a reservation in a private reply while the shared post stays available to everyone in the channel.

Use Node 24.22 or newer in the 24.x series (`.nvmrc`), or Node 26.12 or newer in the 26.x series. The package scripts cover environment preparation, command registration, local development, lint, types, runtime tests, browser checks, build, and deployment. Deployment uploads `.env` values as Worker secrets without printing them. `.env` is ignored by Git.

Required connection values are `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, and `DISCORD_BOT_TOKEN`. Environment preparation generates `SESSION_SECRET` locally. The Discord application needs the deployed `/interactions` URL and `/auth/callback` redirect URL.

People sign in with Discord. A person can also add an email address and sign in with a code or link sent to it. Mail goes out through the `EMAIL` binding. Under `cf dev` nothing is sent: each message is written to a local file and its path is printed in the console.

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

`.github/workflows/check.yml` runs on every pull request as parallel jobs: static checks, the build, the full test suite in shards (merged for the whole-suite Discord message rules), a focused run with both optional modules broken, and browser checks in groups against a local preview. `.github/workflows/mobile.yml` builds and tests the iPhone and Android apps. The `check` job needs every other job in `check.yml` and is the one required status check.

A job runs only when a file it reads has changed since it last passed, on a pull request and on `main` alike. `scripts/ci/needed.mjs` lists the files of each job and makes a key from them; a job that passes stores its key for 30 days as an empty artifact, and a later run skips the job whose key is stored. A merge whose files are the ones the pull request passed with therefore only builds and deploys. A new file counts for every website job until a rule sets it aside. Start Check by hand (`gh workflow run check.yml --ref <branch>`) to run every job.

`.github/workflows/deploy.yml` runs the checks that are still needed on each push to `main`, then deploys with `npm run deploy` in the `production` environment, whose secrets it uses, and waits until `/health` reports the deployed commit. A push deploys only if its commit is newer than the live one, so it never rolls the site back; if the live commit cannot be compared, only the head of `main` deploys. Running it by hand with a commit of `main` that passed `check` redeploys that commit; this works for commits from the pipeline's introduction onward.

To add a job, list its files in `scripts/ci/needed.mjs`, add it to `check.yml` with `needs: changes` and the `if` of its neighbours, start it with `actions/checkout` (with `persist-credentials: false`) and `./.github/actions/setup` (Node, cached install, client bundle; `playwright: "true"` adds Chromium), give it `permissions` and `timeout-minutes`, and end it with `./.github/actions/passed`. Then add it to the `needs` and the rule of the `check` job. A new browser check script goes into `suites` in `scripts/ci/browser-groups.mjs` and runs in the `rest` group unless a group names it.
