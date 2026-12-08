# Discord Activity assets

Upload-ready artwork for the Sharpen application’s Activity Art Assets page.

| Discord field | File             | Format                                                             |
| ------------- | ---------------- | ------------------------------------------------------------------ |
| Background    | `background.png` | 1024 × 576 PNG; clear center for Discord’s UI                      |
| Cover Art     | `cover.png`      | 1024 × 576 PNG; title stays within a centered 13:11 crop           |
| Video Preview | `preview.mp4`    | 640 × 360 H.264 MP4; just under 10 seconds; no audio; under 0.5 MB |

The preview uses the app with isolated sample reservations and blocked production writes. No team data or credentials appear in the video. The images use Sharpen’s dark navy and teal branding, without a duplicate logo mark.

Artwork source: `source-prompts.json`, using the built-in image generation tool. Video source: `scripts/create-activity-preview.mjs`.
