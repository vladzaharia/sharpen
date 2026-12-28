# Sharpen

- User-facing copy stays short. No subtitles or helper descriptions.
- Each app is served on its own host. Build every link with `publicUrl`, never a hand-written host or apex path.
- The default timezone is America/Los_Angeles. Convert local inputs with Temporal and reject ambiguous or nonexistent times.
- Keep bookings, equipment usage, requests, and scheduled posts transactional within the server’s Workshop Durable Object.
- Reserve only after a hollow modal is submitted. Never count a reservation as ring usage. Record usage only for completed work.
- Discord payloads use Discord.js builders where available. Handle native modals, selects, role choices, ephemeral confirmations, and persistent components.
- Every Discord message, including errors and empty states, uses Components V2 with useful contextual controls. Prefer native forms, role/channel/user pickers, thumbnails, galleries, and in-place private navigation. Discord and web controls share the same state and domain validation.
- Tests run in the Workers runtime and must block external network requests. Cover concurrency, duplicate delivery, restart recovery, and scheduling when changing those paths.
- Full code gate is the `check` package script. UI changes also require the browser-check script against the local preview and visual inspection at phone, tablet, and desktop widths.
- Use the cf CLI and cloudflare.config.ts, never introduce a Wrangler configuration.
- Keep operational knowledge and owner runbooks in ~/kb/projects/sharpen. Keep only app documentation in this repository.
- A league source's name appears only in its own folder under `src/team/league/sources/`. Shared code asks the registry.
- A new league source passes the contract suite (`test/league-source-contract.test.ts`) before it merges.
- Every league source is listed in the registry (`src/team/league/sources.ts`). `scripts/check-league-sources.mjs` enforces all three.
- A rulebook is a book in the registry (`src/team/rules/books/books.ts`), with its revision files in `src/team/rules/books/<book>/`. Shared code asks the registry.
- No rulebook is on by default. A server's administrator enables one.
- A rulebook revision file passes the validator in `test/rulebook-files.test.ts` before it merges.

## Surface by role

- Players work in Discord. Every player action works there.
- Captains and Alternates work in Discord and Rally. Dashboard pages are not for them.
- Sharpeners work in Discord or the dashboard.
- Managers and administrators work on the dashboard only. No settings, module switches, setup or other administration in Discord. A Discord refusal may link to the dashboard.
- Before adding a Discord control, name the role it serves. If it is a manager or administrator action, build it on the dashboard only.

## UI rules

These hold for every screen, message and diff. A change that breaks one does not merge.

### One form

The same thing looks and reads the same in every app. `scripts/check-one-form.mjs` holds what it can; its list of waiting files only gets shorter.

- A game, event, session, ice time or practice is one item row: day, sign or crest, name, time and place, one line about me or what is left.
- Dates and times come from `src/core/game-clock.ts`: "7:15 PM", "Sat Dec 26", Tonight from 5 PM, "1 h 15 min", weeks from Sunday, the zone only when it is not the reader's.
- `Slab` with `views` changes the page, one on a page. `Chips` narrow a list and show counts. `Segmented` is a value in a form.
- An answer is one joined control, In, Maybe, Out. Its words come from `src/core/answers.ts`, results ("Lost 2–3 OT") from `src/core/results.ts`.
- `Place` heads a page: the name of its menu entry (`src/copy.ts`), one fact, one action at the end of the line. Its sign comes from `web/shell/meanings.ts`.
- What one does and finishes is a `Task`, a yes or no a `ConfirmDialog`. The word is "Save"; a page of settings has the bar of `web/shell/save-bar.tsx`.
- Empty: one fact without a period and one button. Failed: in Front Office a page names the thing, "Couldn't load games", with Try again, a refusal keeps the server's words, and one strip stands only where older content stays beneath it. Gone: "Drill not found" and the way to its list.
- "Add <thing>" with a plus (`AddButton`, `AddAction`), Edit with a pencil, Share with the share sign. A session keeps "Schedule".
- The way back is one arrow at the left of the title.
- A page chooses its columns by its own width (`@container shell-main` or its own named container), never by the window's alone: a side can stand beside it. What stands at its right end stays clear of the slanted edge.

### Every surface

- Each decoration must orient, show state or save a step. Delete any that does none of these.
- No eyebrow labels, section numbers, taglines or product slogans. Empty states state the fact and use an action the reader can take. Omit canned jokes throughout the product. A heading names the content (the session's name, "Hollows"), never the product.
- Copy is about the person's task. Never describe the system, its architecture, its queue or its storage, and never show an enum, field or option name.
- One name per concept: "Walk-in" (never "Ad-hoc" or "Walk-up"), "passes" for blade work, "cycles" for ring life. Shared words live in `src/copy.ts`.
- Sentence case everywhere, including promo art. The one exception is a menu group heading, which is small, uppercase and dimmed. No trailing period on a heading, no zero-padded numbers, real plurals ("1 pair", "2 pairs").
- No line of copy that repeats a nearby button, select value or heading.
- A disabled control keeps its action label and looks disabled. It is never relabelled as an instruction.
- Never show a hard-coded value as data.
- A field whose value other people see states who sees it, in one line.
- Numbers shown to people are one-based.

### Status

- Badge only exceptions and outcomes (Low, Empty, Cancelled, Revoked, Post failed, Retrying, Sharpened, Not sharpened). A default state (OK, Reserved, Requested, Posted, Assigned) gets no badge.
- No status column whose value is the same on every row, and no "ready", "online", "live" or "verified" indicator.
- Tone follows the outcome: success only for completed work, error only for a failure, "Not sharpened" neutral.
- Two surfaces showing the same state derive it from the same function.
- Animate an in-flight process, a change of state (a move up, an answer saved, a spot filled) or an outcome (a final score, a celly). Every animation has a reduced-motion guard and never delays or moves a control.

### Web

- One accent plus the semantic tones. No gradients, no purple, no background blobs or blur. The one exception is the button that starts Discord sign-in, which uses Discord's colour and logo.
- The buttons that start Apple or Google sign-in carry that provider's own mark as its guidelines require (Apple's logo in the text colour, Google's four-colour G) on the neutral control.
- Monospace only for copyable codes. Shadows only on overlays (popover, modal, sheet, toast).
- A list of like items is one panel with dividers, never a grid of identical bordered cards. No bordered box inside a panel, and no panel holding a single row or button.
- Icons come from lucide-react only: at most one per button or nav item, never repeated on every row. The signs for where a person is known from are the exception. No Unicode emoji in headings or controls.
- Build from the shared foundation (control height token, type scale, Modal, Sheet, ConfirmDialog, Form and Field, Failure, Empty, toast, Badge). Do not restyle a one-off.
- For SharpenUI changes, follow [the package guidance](packages/ui/AGENTS.md) and exercise the examples in the public Development guide.

### Discord

- Emojis accent the words; they are never the content. Every fact is written in words, and its emoji from the custom set sits beside it. A line made of emojis, or of an emoji and a bare number or date, is not allowed. An emoji that carries no information is removed.
- The custom emoji set is the icon set. One emoji, one meaning; never two emojis for one meaning or one emoji for two. No Unicode emoji or glyphs.
- Buttons and select options keep their text label.
- A setting or choice that changes what someone receives says what they will receive, in a few words, where they choose it.
- Button emoji come from the one-to-one action map keyed by custom-id action. None is guessed from label text.
- A title carries an emoji only when it is the message's status.
- Every message has controls that relate to it and that its reader may use. Never inject the same control into every message.
- No thumbnail or image unless it shows what the message is about.
