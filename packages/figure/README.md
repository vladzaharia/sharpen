# Hockey figures

Skaters, goalies, sticks, puck and rink in 3D, posed from the 14 points and the stick of a game's record. glTF models and one small module for three.js.

## Use

```ts
import { kitFrom, newStance, openFigures, openInk, openTrack, STYLES } from "../packages/figure/src";

const figures = openFigures({ get: (name) => fetch(`/figure/${name}`).then((r) => r.arrayBuffer()) });
await figures.load("playbook");
const ink = openInk(renderer);

const track = openTrack({ rate: 5, from: 0, xyz, how, sure, stick }); // a path of the record, feet on the rink
const one = figures.make({ kit: kitFrom("#6fb3dd"), number: 72, name: "Shoresy", crest: "SB", letter: "C" });
scene.add(one.object);

const stance = newStance();
// in every picture: seconds of the film, seconds since the last picture
one.object.visible = track.at(seconds, stance);
one.pose(stance, dt);
ink.ready();
renderer.render(scene, camera);
ink.draw(scene, camera, STYLES.playbook.drawing); // not for Broadcast, which has no drawing
```

`viewer/page/world.ts` is a whole scene: rink, light, pen, detail by distance, and the programs built before the first picture.

- **Space:** meters, +Y up, the middle of the ice at 0, +X toward x = 200 of the record, +Z toward y = 0. `track.at` has turned the record's feet into it.
- **Any time, any order:** the same second gives the same stance. Only the sweater's hem remembers; `dt` 0 lets it hang.
- **Kit:** one color is enough (`kitFrom`); every part can have its own (`gear`). `crest` is letters or a logo. `wear()` changes it at once.
- **Styles:** `STYLES` in `src/styles.ts`, Playbook when none is named. All of them use the same skeleton. Those with a `drawing` are drawn by the pen.
- **Better:** `better(stance, topic, amount)` gives the better stance, `measure(stance)` the numbers, `ghost(color)` the clear shape.
- **Far away:** `detail(1)` from about 12 m, `detail(2)` from about 30 m.
- **What was not seen:** `honest = true` draws it paler.

## Files

| | |
|---|---|
| `assets/` | The models. glTF 2.0, one skin each, bones named as in VRM, moves as animations. They are packed with meshopt and WebP |
| `src/track.ts` | Joints of the film to smooth movement |
| `src/solve.ts` | A stance to the bones: length kept, blades on the ice, hands on the shaft |
| `src/figure.ts`, `kit.ts`, `styles.ts`, `swing.ts` | The figure, what it wears, how it looks, how the hem swings |
| `src/ink.ts`, `drawing.ts` | The pen around the shapes; paper, colors and marks of each drawing, and the rink's lines |
| `src/moves/`, `ideal.ts` | Moves as they should look; the better stance |
| `src/stage.ts`, `rink.ts` | Light and ice; the rink and its skin |
| `fit/refit.py` | Lays the bodies of a film once more on what its camera saw. For drawing only |
| `model/` | Blender scripts that make every model from nothing, but for a head (`SOURCES.md`) |
| `check/` | `match` lays the figure over the film and measures how well it fits, `motion` finds joints that jump |
| `viewer/` | The page to look at it all: `node viewer/build.mjs [models] [folder to write to]` |

Nothing from a real film belongs here. The page reads its film, bodies and `scene.json` from a folder outside the repository and shows a drawn minute without them.

## Make the models again

```sh
for part in head glove skate stick puck soft goalie cartoon bones; do blender -b --factory-startup -P model/$part.py; done
node model/moves.mjs ~/hone-measure/run/figure-3d
blender -b --factory-startup -P model/assemble.py -- out real
model/pack.sh out assets 1024 real-skater real-goalie
```
