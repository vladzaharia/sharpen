# Sharpen for Discord

## App identity

| Use                     | Asset                                          | Pixels      |
| ----------------------- | ---------------------------------------------- | ----------- |
| App icon and bot avatar | [Slot Cut](../icon-1024.png)                   | 1024 × 1024 |
| Smaller icons           | [512](../icon-512.png), [128](../icon-128.png) | Square      |
| Profile banner          | [In?](profile-banner.png)                      | 1360 × 480  |

## Activity shelf

| Field         | Asset                         | Format                     |
| ------------- | ----------------------------- | -------------------------- |
| Cover art     | [In?](cover.png)              | 2048 × 1152 PNG            |
| Background    | [Blue line](background.png)   | 2048 × 1152 PNG            |
| Video preview | [From In to won](preview.mp4) | 640 × 360 MP4, 9.6 seconds |

The [Activity shelf](https://docs.discord.com/developers/activities/development-guides/assets-and-metadata) can show the cover at 16∶9 or 13∶11. In the preview a ticket arrives, Conway presses In, Gaffney fills the empty net and Ice Owls win. The silent H.264 loop is under 1 MB.

## App directory

The [discovery art](discovery.png), In? once more, and the [media carousel](https://support-dev.discord.com/hc/en-us/articles/6378525413143-App-Directory-App-profile-pages) use 1920 × 1080 PNGs. This order follows a player, a captain and a sharpener.

1. [One tap and you’re in](gallery-reply.png), the ticket in Discord
2. [Set your lines](gallery-lineup.png), the lineup in Rally
3. [Know your hollow](gallery-sharpening.png), the receipt in Grind

## Rich presence

Each [presence image](https://docs.discord.com/developers/rich-presence/best-practices) is a 1024 × 1024 PNG.

| Asset key    | Image                                     |
| ------------ | ----------------------------------------- |
| `gameday`    | [Net](presence-gameday.png)               |
| `lineup`     | [Sweater](presence-lineup.png)            |
| `sharpening` | [Ring and blade](presence-sharpening.png) |
| `general`    | [Mark on a puck](presence-general.png)    |

The artwork uses fictional players. Each image has a matching SVG source in the repository.

## Make them again

```sh
node scripts/activity-reel/build-art.mjs
node scripts/create-activity-preview.mjs
node scripts/package-discord.mjs
```

`scripts/activity-reel/capture-ticket.mjs` takes the message in the reply picture, and the buttons in the preview, from the pages of `npm run discord:preview`. `scripts/build-store-lettering.py` makes the outlines of the small lettering.
