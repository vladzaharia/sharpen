# Discord Activity assets

Upload-ready artwork for the Sharpen application’s Activity Art Assets page.

| Discord field | File             | Format                                                              |
| ------------- | ---------------- | ------------------------------------------------------------------- |
| Background    | `background.png` | 1024 × 576 PNG; clear center for Discord’s UI                       |
| Cover Art     | `cover.png`      | 1024 × 576 PNG; left-aligned title with clear space above the blade |
| Video Preview | `preview.mp4`    | 640 × 360 H.264 MP4; just under 10 seconds; no audio; under 0.5 MB  |

The preview is a silent marketing promo: animated skate artwork, hollow choices, a slot confirmation, and the approved Sharpen cover. The artwork uses Sharpen’s dark navy and teal branding.

Artwork source: `source-prompts.json`, using the built-in image generation tool. The clean motion layer is `promo-art.png`. Video source: `scripts/create-activity-preview.mjs`, using vector motion graphics and FFmpeg.
