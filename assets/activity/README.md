# Sharpen for Discord

## App identity

| Use                     | Asset                                          | Pixels      |
| ----------------------- | ---------------------------------------------- | ----------- |
| App icon and bot avatar | [Slot Cut](../icon-1024.png)                   | 1024 × 1024 |
| Smaller icons           | [512](../icon-512.png), [128](../icon-128.png) | Square      |
| Profile banner          | [The save](profile-banner.png)                 | 1360 × 480  |

## Activity shelf

| Field         | Asset                              | Format                     |
| ------------- | ---------------------------------- | -------------------------- |
| Cover art     | [Goalie save](cover.png)           | 2048 × 1152 PNG            |
| Background    | [Empty rink](background.png)       | 2048 × 1152 PNG            |
| Video preview | [A sub takes the net](preview.mp4) | 640 × 360 MP4, 9.9 seconds |

The [Activity shelf](https://docs.discord.com/developers/activities/development-guides/assets-and-metadata) can show the cover at 16∶9 or 13∶11. The preview follows Remy from a Discord invite through lineup publication in Rally to the save. The silent H.264 loop is under 1 MB.

## App directory

[Discovery art](discovery.png) and the [media carousel](https://support-dev.discord.com/hc/en-us/articles/6378525413143-App-Directory-App-profile-pages) use 1920 × 1080 PNGs. This order follows a player, a captain and a sharpener.

1. [Lu replies in Discord](gallery-reply.png)
2. [Kim publishes the lineup with Remy in goal](gallery-lineup.png)
3. [Jo’s sharpening receipt](gallery-sharpening.png)

## Rich presence

Each [presence image](https://docs.discord.com/developers/rich-presence/best-practices) is a 1024 × 1024 PNG.

| Asset key    | Image                                      |
| ------------ | ------------------------------------------ |
| `gameday`    | [Goalie mask](presence-gameday.png)        |
| `lineup`     | [Jersey](presence-lineup.png)              |
| `sharpening` | [Skate and wheel](presence-sharpening.png) |
| `general`    | [Puck](presence-general.png)               |

The artwork uses fictional players. Each image has a matching SVG source in the repository.
