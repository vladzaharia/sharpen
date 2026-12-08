# Sharpen

- User-facing copy stays short. No subtitles or helper descriptions.
- The default timezone is America/Los_Angeles. Convert local inputs with Temporal and reject ambiguous or nonexistent times.
- Keep bookings, equipment usage, requests, and scheduled posts transactional within the server’s Workshop Durable Object.
- Reserve only after a hollow modal is submitted. Never count a reservation as ring usage. Record usage only for completed work.
- Discord payloads use Discord.js builders where available. Handle native modals, selects, role choices, ephemeral confirmations, and persistent components.
- Every Discord message, including errors and empty states, uses Components V2 with useful contextual controls. Prefer native forms, role/channel/user pickers, thumbnails, galleries, and in-place private navigation. Discord and web controls share the same state and domain validation.
- Tests run in the Workers runtime and must block external network requests. Cover concurrency, duplicate delivery, restart recovery, and scheduling when changing those paths.
- Full code gate is the `check` package script. UI changes also require the browser-check script against the local preview and visual inspection at phone, tablet, and desktop widths.
- Use the cf CLI and cloudflare.config.ts, never introduce a Wrangler configuration.
- Keep operational knowledge and owner runbooks in ~/kb/projects/sharpen. Keep only app documentation in this repository.
