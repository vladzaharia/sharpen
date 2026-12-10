# Discord Activity art

Upload-ready art for the Sharpen application in the Discord developer portal. Each PNG has its SVG source beside it.

Under Activities > Art Assets:

| Field         | File             | Format                                         | Shows                                                                                                   |
| ------------- | ---------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Background    | `background.png` | 1024 × 576 PNG                                 | The dark arena, no text, clear centre for Discord's UI                                                  |
| Cover Art     | `cover.png`      | 1024 × 576 PNG                                 | The arena lit, the Sharpen lockup, skaters on a goal play                                               |
| Video Preview | `preview.mp4`    | 640 × 360 H.264, 9.9 s, no audio, under 0.5 MB | The rink lights up, a game card posts, teammates tap In, the lineup fills, skaters score, then the logo |

Under Rich Presence > Art Assets, upload with these asset keys:

| Asset key    | File                      | Shows                                |
| ------------ | ------------------------- | ------------------------------------ |
| `gameday`    | `presence-gameday.png`    | The arena with a goal play           |
| `lineup`     | `presence-lineup.png`     | A half rink with the lineup in place |
| `sharpening` | `presence-sharpening.png` | A skate on the sharpening wheel      |
| `general`    | `presence-general.png`    | The rink from above with the mark    |

All presence art is 1024 × 576 PNG.

## Rebuild

Needs `npm ci`, Playwright Chromium and `ffmpeg`.

- Stills: `node scripts/activity-reel/build-art.mjs [cover|background|presence-gameday|...]` rewrites the SVG and PNG files here.
- Video: `node scripts/create-activity-preview.mjs` renders `preview.mp4` and checks its size, length and format.

The drawings live in `scripts/activity-reel/`.
