"""The cartoon style: big head, broad shoulders, fat gloves, tall skates, on the skeleton everybody shares.

  blender -t 5 -b --factory-startup -P cartoon.py

Writes parts/cartoon.blend and the textures and sweater-uv.json in parts/cartoon/. cartoon_try.py poses it and takes the pictures.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cartoon_gear as gear
import cartoon_goalie as goalie
import cartoon_head as head
import cartoon_paint as paint
import cartoon_sweater as sweater
import tools as T
from cartoon_form import pack

OUT = os.path.join(T.WORK, "parts", "cartoon")
os.makedirs(OUT, exist_ok=True)
at = lambda name: os.path.join(OUT, name)

T.fresh()
sheet = [
    gear.glove(), gear.skate(), gear.skate(goalie=True), gear.sock(), gear.pants(), gear.stick("stickRight", gear.PLAYER), gear.stick("goalieStickRight", gear.KEEPER),
    head.helmet(), head.cage(), head.visor(), head.strap(), head.mask(), goalie.pad(), goalie.catcher(), goalie.blocker(),
]
skin = head.skin()
print("texels a meter, gear and skin:", round(pack(sheet)), round(pack([skin])))
things = {t.name: t for t in sheet}
# Twins that take their place on the sheet from the first: the left sticks, and pants cut wider for the goalie.
twins = [things[n].mirrored(n.replace("Right", "Left"), axis=2, at=gear.HEEL[2]) for n in ("stickRight", "goalieStickRight")]
twins.append(gear.pants("goaliePants", 0.018))
twins[-1].uv = things["pants"].uv
obs = {t.name: t.build() for t in [*sheet, *twins, skin]}
first, laid, info, about = sweater.make("sweater", sweater.SKATER)
second, _, _, about2 = sweater.make("goalieSweater", sweater.GOALIE, laid)
obs["sweater"], obs["goalieSweater"] = first.build(), second.build()
with open(at("sweater-uv.json"), "w") as f:
    json.dump({"islands": info}, f, indent=1)
T.counts(obs.values())

paint.gear(sheet, [obs[t.name] for t in sheet], at("cartoon"))
paint.skin(skin, obs["skin"], at("skin"))
paint.cloth(obs["sweater"], about, at("sweater"))
paint.cloth(obs["goalieSweater"], about2, at("goalieSweater"))
for name, ob in obs.items():
    maps = "skin" if name == "skin" else name if name.lower().endswith("sweater") else "cartoon"
    ob.data.materials.clear()
    ob.data.materials.append(T.material(maps, at(maps + "_color.png"), at(maps + "_normal.png"), at(maps + "_orm.png")))
    ob.data.attributes.remove(ob.data.attributes["piece"])
    T.tint(ob)
T.save("cartoon")
