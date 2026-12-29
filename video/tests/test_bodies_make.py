"""From what the network says of drawn people to the files of the record."""

from __future__ import annotations

import gzip
import json
import re
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from typing import Any
from unittest.mock import patch

import numpy as np
from processor.weights import Model
from record_made_up import made_up
from test_bodies_read import StandIn, drawn, network, on_chip, ticks
from vision import chip
from vision.media import VisionError
from vision.record.bodies import make
from vision.record.bodies.fill import Body, _Arm, _on_line, fill
from vision.record.bodies.join import join, kept
from vision.record.bodies.make import Bodies, _clear
from vision.record.bodies.read import Look, Use
from vision.record.bodies.space import (
    _FORE,
    _UPPER,
    ARM,
    G_STICK,
    GRIP,
    HEEL,
    SLIDE,
    STICK,
    TOE,
    USUAL_FILE,
    Floats,
    beat,
    figure,
    film,
    unit,
    usual,
)
from vision.record.bodies.write import Written, write
from vision.record.body import ANKLE, STEP_A_FOOT
from vision.record.form import check_parts, unpack
from vision.rinkmap import Camera
from vision.rinks import maps

HEAD, PARTS = made_up()
CAMERA = Camera(0, 0, 0, 0, 0, 0, 0.0008, 960, 1920)  # Where it hangs is the head's.
RINK = replace(maps()[0], sheet_id="made-up", version=1, camera=CAMERA)
CLOSED = 4
USE = Use(256, 0.6, 0.4)


def stood(n: int, kind: str = "skater") -> tuple[Floats, Floats, Floats]:
    """Somebody who goes in a bow, hands and stick with them: spots, way and points."""
    t = np.arange(n) / 10
    spots = np.stack((100 + 60 * np.sin(t / 6), 45 + 25 * np.cos(t / 5)), 1)
    way = np.unwrap(np.arctan2(*np.gradient(spots, axis=0).T[::-1]))
    return spots, way, points_at(spots, way, kind)


def points_at(spots: Floats, way: Floats, kind: str, stick: Floats | None = None) -> Floats:
    n, hand = len(spots), -1 if kind == "goalie" else 1
    speed, still, one = np.full(n, 14.0), np.zeros(n), np.ones(n)
    stance = usual(speed, still, still, np.cumsum(beat(speed)) / 10, one, hand, kind, still, way)
    return figure(stance, spots, hand, kind == "goalie", one, stick)


def looks_at(
    path: int, first: int, points: Floats, spots: Floats, way: Floats, camera: Camera
) -> list[Look]:
    """What a network without a fault says of them, at every second moment."""
    out = []
    for i in range(first % 2, len(points), 2):
        ahead = np.array([np.cos(way[i]), np.sin(way[i]), 0])
        feet = [
            points[i, ankle] + along * ahead - [0, 0, ANKLE]
            for ankle in (0, 5)
            for along in (-HEEL, TOE)
        ]
        nobody = np.zeros((3, 3))
        there = film(camera, np.concatenate((points[i, :14], feet, nobody, points[i, 14:])))
        chance = np.array([0.95] * 18 + [0] * 3 + [0.95] * 3)
        toward = np.arctan2(spots[i, 1] - camera.y, spots[i, 0] - camera.x)
        turn = np.degrees(way[i] - toward - np.pi)
        ways = np.tile([turn, 0.9], (4, 1))
        at = (first + i) / 10
        out.append(Look(path, at, np.column_stack((there, chance)), ways, 0.95))  # type: ignore[arg-type]
    return out


def places() -> dict[int, tuple[int, str, Floats]]:
    """Path, first moment, kind and spots, of whoever has a place all the time."""
    out = {}
    for ident, kind, _, _, _, first, last in PARTS["paths"][0]:
        rows = [(n, r) for n in PARTS["places"] for r in PARTS["places"][n] if r["id"] == ident]
        spots = np.concatenate([np.cumsum([r["x"], r["y"]], 1).T / 10 for _, r in rows])
        if len(spots) == last - first + 1 and all(set(r["how"]) <= set("swf") for _, r in rows):
            out[ident] = (first, kind, spots)
    return out


def game(processors: int, model: Model | None = None, **other: Any) -> Bodies:
    return Bodies(
        model or network(),
        HEAD,
        PARTS,
        {CLOSED},
        processors,
        **{"known": [RINK], "use": USE} | other,
    )


def told(processors: int) -> tuple[dict[int, bytes], dict[int, Floats]]:
    """The drawn game with everybody read, and where they were."""
    truth = {}
    with game(processors) as bodies:
        for ident, (first, kind, spots) in places().items():
            if ident not in bodies.kinds:
                continue
            way = np.unwrap(np.arctan2(*np.gradient(spots, axis=0).T[::-1]))
            points = points_at(spots, way, kind)
            truth[ident] = points
            said = looks_at(ident, first, points, spots, way, bodies.camera)
            bodies.looks[ident] = [kept(look) for look in said]
        return bodies.finish()[0], truth


def opened(row: dict[str, Any]) -> Floats:
    values = np.array(row["body"] + (row["stick"] or [[0] * len(row["body"][0])] * 9))
    return np.cumsum(values, 1).T.reshape(-1, 17, 3) / STEP_A_FOOT


class Space(unittest.TestCase):
    def test_the_page_has_the_same_usual_stances(self) -> None:
        page = json.loads(USUAL_FILE.read_text())
        zero, n = np.zeros(8), page["stride"]
        for name, kind, speed, phase, amp in (
            ("standing", "skater", 0, zero, zero),
            ("goalie", "goalie", 0, zero, zero),
            ("striding", "skater", n, np.arange(8) / 8, zero + 1),
        ):
            stance = usual(np.full(8, float(speed)), zero, zero, phase, amp, 1, kind, zero, zero)
            made = (
                figure(stance, np.zeros((8, 2)), 1, kind == "goalie", zero + 1).reshape(8, 51) * 100
            )
            np.testing.assert_allclose(np.broadcast_to(page[name], (8, 51)), made, atol=0.51)

    def test_a_point_above_the_ice_hides_the_ice_behind_it(self) -> None:
        camera = Camera(10, -20, 15, 0.1, -0.35, 0.02, 0.0008, 960, 1920)
        x, y, z = np.array([5.0, 60.0]), np.array([30.0, 8.0]), np.array([0.0, 4.0])
        far = 15 / (15 - z)
        behind = camera.feet(*camera.picture(x, y, z))
        np.testing.assert_allclose(behind, (10 + (x - 10) * far, -20 + (y + 20) * far))


class Filling(unittest.TestCase):
    camera = Camera(100, -20, 25, 0, -0.45, 0, 0.0008, 960, 1920)

    def filled(self, keep: slice | list[int], kind: str = "skater") -> tuple[Body, Floats]:
        spots, way, points = stood(120, kind)
        looks = np.array([kept(k) for k in looks_at(1, 0, points, spots, way, self.camera)])
        body = fill(join(kind, 0, spots, looks[keep], self.camera, USE), self.camera, (100, 42.5))
        assert body is not None
        return body, points

    def test_what_was_seen_is_found_again(self) -> None:
        for kind in ("skater", "goalie"):
            body, points = self.filled(slice(None), kind)
            miss = np.linalg.norm(body.points - points, axis=2)[2:-2] * 12
            self.assertLess(np.median(miss), 3)

    def test_a_place_too_far_or_too_near_is_put_right(self) -> None:
        for kind, far in (("goalie", -3.0), ("skater", 2.6), ("skater", 0.0)):
            spots, way, points = stood(60, kind)
            looks = looks_at(1, 0, points, spots, way, self.camera)
            away = spots - (self.camera.x, self.camera.y)
            away /= np.linalg.norm(away, axis=1)[:, None]
            told = np.array([kept(look) for look in looks])
            seen = join(kind, 0, spots + far * away, told, self.camera, USE)
            body = fill(seen, self.camera, (100, 42.5))
            assert body is not None
            middle = (body.points - points)[:, [0, 2, 3, 5], :2].mean(1)
            self.assertLess(np.median(np.linalg.norm(middle, axis=1)), 0.5)

    def test_a_second_of_somebody_else_does_not_take_the_body_there(self) -> None:
        spots, way, points = stood(120)
        away = spots - (self.camera.x, self.camera.y)
        away /= np.linalg.norm(away, axis=1)[:, None]
        for feet in (3, 5):
            front = points.copy()
            front[50:60, :, :2] -= feet * away[50:60, None]
            looks = looks_at(1, 0, front, spots, way, self.camera)
            told = np.array([kept(look) for look in looks])
            body = fill(join("skater", 0, spots, told, self.camera, USE), self.camera, (100, 42.5))
            assert body is not None
            middle = (body.points - points)[:, [0, 2, 3, 5], :2].mean(1)
            self.assertLess(np.linalg.norm(middle, axis=1).max(), 2.4)
            self.assertLess(np.linalg.norm(np.diff(middle, axis=0), axis=1).max(), 0.7)

    def test_the_letters_say_where_a_point_comes_from(self) -> None:
        keep = [*range(10), *range(14, 20), *range(40, 60)]  # Away 0.8 s and 4 s.
        body, _ = self.filled(keep)
        spots, _, _ = stood(120)
        rows = write(0, spots, np.ones(120, bool), "skater", body)
        text = rows.how[:, 0].tobytes().decode()
        self.assertEqual(text[:20], "s" * 10 + "f" * 4 + "s" * 6)
        self.assertEqual(text[20:], "f" * 20 + "s" * 20)
        body, _ = self.filled([*range(10), *range(13, 60)])
        rows = write(0, spots, np.ones(120, bool), "skater", body)
        self.assertEqual(rows.how[:, 0].tobytes().decode()[8:15], "sswwwss")
        self.assertTrue((rows.sure[10:13, :] < ord("9")).all())

    def test_nobody_read_gives_no_body(self) -> None:
        spots, _, _ = stood(50)
        self.assertIsNone(
            fill(
                join("skater", 0, spots, np.zeros((0, 73)), self.camera, USE),
                self.camera,
                (100, 42.5),
            )
        )

    def test_a_path_with_a_size_of_its_own_goes_without(self) -> None:
        body, _ = self.filled(slice(None))
        spots, _, _ = stood(120)
        level = np.column_stack((spots, np.zeros(120)))[:, None]
        for size in (0.98, 1.02):
            own = body._replace(points=level + (body.points - level) * size)
            self.assertIsNone(write(0, spots, np.ones(120, bool), "skater", own))


class Sticks(unittest.TestCase):
    """A stick that is held elsewhere than the body alone would have it, and its line seen."""

    camera = Camera(100, -20, 25, 0, -0.45, 0, 0.0008, 960, 1920)
    arms = ((10, 9, 8), (11, 12, 13))

    def told(self, kind: str = "skater") -> tuple[list[Look], Floats]:
        """Looks whose butt and heel are too unsure to build the body with, and the truth."""
        spots, way, points = stood(120, kind)
        t = np.arange(120) / 10
        length = G_STICK if kind == "goalie" else STICK
        stick = points[:, 14:16].copy()
        stick[:, 1, :2] += 0.5 * np.stack((np.sin(t), np.cos(1.3 * t)), 1)
        stick[:, 1, 2] = 0.1
        stick[:, 0] = stick[:, 1] + unit(stick[:, 0] - stick[:, 1]) * length
        points = points_at(spots, way, kind, stick)
        looks = looks_at(1, 0, points, spots, way, self.camera)
        for look in looks:
            look.points[21:, 2] = 0.5
        return looks, points

    def built(self, looks: list[Look], kind: str = "skater") -> Body:
        spots, _, _ = stood(120, kind)
        rows = np.array([kept(look) for look in looks])
        body = fill(join(kind, 0, spots, rows, self.camera, USE), self.camera, (100, 42.5))
        assert body is not None
        return body

    def off_shaft(self, points: Floats, wrist: int) -> Floats:
        shaft = unit(points[:, 15] - points[:, 14])
        return np.linalg.norm(np.cross(points[:, wrist] - points[:, 14], shaft), axis=1)

    def test_the_stick_goes_back_to_its_line_and_the_hands_with_it(self) -> None:
        for kind, length in (("skater", STICK), ("goalie", G_STICK)):
            looks, truth = self.told(kind)
            body = self.built(looks, kind)
            alone = self.built([look._replace(line=0.0) for look in looks], kind)
            put = body.chance[:, 17] > 0
            hands = (8,) if kind == "goalie" else (13, 8)
            hold = np.max([self.off_shaft(truth, hand) for hand in hands], 0) < 0.05
            self.assertGreater(put[::2][hold[::2]].mean(), 0.9)
            self.assertFalse(put[1::2].any())
            # On film: butt and heel of the stick are on the line that was seen.
            seen, made = film(self.camera, truth[put, 14:16]), film(self.camera, body.points[put])
            along = seen[:, 0] - seen[:, 1]
            across = unit(along[:, ::-1] * (1, -1))
            for end in (14, 15):
                away = ((made[:, end] - seen[:, 1]) * across).sum(1)
                self.assertLess(np.abs(away).max(), 0.2)
            heel = np.linalg.norm(body.points[:, 15] - truth[:, 15], axis=1) * 12
            before = np.linalg.norm(alone.points[:, 15] - truth[:, 15], axis=1) * 12
            self.assertLess(np.median(heel), 1)
            self.assertGreater(np.median(before), 3)
            np.testing.assert_allclose(
                np.linalg.norm(body.points[:, 14] - body.points[:, 15], axis=1), length, atol=1e-6
            )
            for hand in hands:
                self.assertLess(self.off_shaft(body.points[put], hand).max(), 0.1)

    def test_arms_keep_their_length_and_their_way_and_nothing_jumps(self) -> None:
        looks, truth = self.told()
        body = self.built(looks)
        alone = self.built([look._replace(line=0.0) for look in looks])
        for shoulder, elbow, wrist in self.arms:
            for a, b, long in ((shoulder, elbow, _UPPER), (elbow, wrist, _FORE)):
                bone = np.linalg.norm(body.points[:, a] - body.points[:, b], axis=1)
                self.assertLess(np.abs(bone - long).max(), 0.04)
            # The elbow is on the side of the arm on which the body had it.
            sides = []
            for points in (body.points, alone.points):
                line = unit(points[:, wrist] - points[:, shoulder])
                out = points[:, elbow] - points[:, shoulder]
                sides.append(unit(out - line * (out * line).sum(1)[:, None]))
            self.assertGreater((sides[0] * sides[1]).sum(1).min(), 0)
        for mark in (8, 13, 14, 15, 16):
            steps = np.linalg.norm(np.diff(body.points[:, mark], axis=0), axis=1)
            usual = np.linalg.norm(np.diff(truth[:, mark], axis=0), axis=1)
            self.assertLess(steps.max(), usual.max() + 0.5, mark)

    def test_between_looks_the_stick_is_carried_and_then_is_the_bodys_own(self) -> None:
        looks, _ = self.told()
        faint = [look._replace(line=0.39) if 20 <= n < 50 else look for n, look in enumerate(looks)]
        body, alone = self.built(faint), self.built([k._replace(line=0.0) for k in looks])
        self.assertFalse((body.chance[40:99, 17:] > 0).any())
        away = np.linalg.norm(body.points[:, 15] - alone.points[:, 15], axis=1)
        self.assertGreater(away[:39].max(), 0.3)
        self.assertLess(np.abs(np.diff(away[38:80])).max(), 0.05)
        self.assertLess(away[60:80].max(), 0.01)

    def test_a_blade_with_no_place_leaves_the_bodys_own_stick_unsure(self) -> None:
        looks, _ = self.told()
        alone = self.built([look._replace(line=0.0) for look in looks])
        for u, v in ((0, 0), (900, 0)):  # The heel up in the stands, or far off on the ice.
            for look in looks:
                look.points[22, :2] = look.points[21, :2] + (u, v or -2000)
            body = self.built(looks)
            np.testing.assert_allclose(body.points[:, 14:], alone.points[:, 14:])
            self.assertFalse((body.chance[:, 17:] > 0).any() or body.worked[:, 17:].any())
            self.assertLessEqual(body.likely[::2, 17:].max(), 0.4)
            spots, _, _ = stood(120)
            rows = write(0, spots, np.ones(120, bool), "skater", body)
            assert rows is not None
            self.assertEqual(set(rows.how[:, 17].tobytes().decode()), {"f"})

    def test_looks_between_the_written_moments_say_their_stick_is_unsure_too(self) -> None:
        spots, _, _ = stood(120)
        for later in (0, 1):
            looks = [look._replace(at=look.at + later / 10) for look in self.told()[0]]
            for n, look in enumerate(looks):
                if n % 5 in (2, 3):  # Two looks after each other with no place on the ice.
                    look.points[22, :2] = look.points[21, :2] + (0, -2000)
            body = self.built(looks)
            rows = write(0, spots, np.ones(120, bool), "skater", body)
            assert rows is not None
            # The written moment of the first of them, or the one between the two.
            how, sure = rows.how[2 + later :: 5, 17:], rows.sure[2 + later :: 5, 17:]
            self.assertEqual(set(how.tobytes().decode()), {"f"})
            self.assertLessEqual(sure.max(), ord("4"))

    def test_a_stick_out_of_reach_is_turned_on_its_line_until_the_arm_reaches(self) -> None:
        _, truth = self.told()
        own, shoulder = truth[:, 14:16], truth[:, 10]
        seen = film(self.camera, own)
        # They stand nearer to the camera than the stick's nearest place on that line.
        away = shoulder + 1.0 * unit((self.camera.x, self.camera.y, 5) - shoulder)
        arm = _Arm(away, (GRIP, GRIP + SLIDE), np.ones(len(own)))
        reach = []
        for arms in ([], [arm]):
            stick = _on_line(self.camera, seen, own, STICK, arms)
            down = unit(stick[:, 1] - stick[:, 0])
            low = np.clip(((away - stick[:, 0]) * down).sum(1), *arm.at)
            reach.append(np.linalg.norm(stick[:, 0] + down * low[:, None] - away, axis=1))
            # It keeps its length, its blade and its line on film.
            np.testing.assert_allclose(np.linalg.norm(stick[:, 0] - stick[:, 1], axis=1), STICK)
            np.testing.assert_allclose(stick[:, 1], own[:, 1], atol=0.05)
            across = unit((seen[:, 0] - seen[:, 1])[:, ::-1] * (1, -1))
            off = ((film(self.camera, stick[:, 0]) - seen[:, 1]) * across).sum(1)
            self.assertLess(np.abs(off).max(), 0.2)
        far = reach[0] > ARM + 0.05
        self.assertGreater(far.mean(), 0.3)
        self.assertLess(reach[1][far].max(), ARM + 0.01)

    def test_a_skater_without_a_stick_has_none(self) -> None:
        looks, _ = self.told()
        body = self.built([look._replace(line=0.1) for look in looks])
        self.assertFalse(body.stick)
        self.assertTrue(self.built(looks).stick)


class Game(unittest.TestCase):
    def test_a_map_of_a_flatter_film_is_put_on_the_canvas(self) -> None:
        with game(1, known=[], drawn=[RINK.onto(RINK.picture[1] // 2)]) as bodies:
            with game(1) as usual:
                self.assertEqual(bodies.camera, usual.camera)

    def test_the_files_hold_who_was_seen_and_nobody_closed(self) -> None:
        files, truth = told(1)
        with game(1) as bodies:
            head = {**HEAD, "parts": {**HEAD["parts"], "body": bodies.made}}
        rows = {n: unpack("body", data, head) for n, data in files.items()}
        check_parts({**PARTS, "body": rows}, head)
        self.assertNotIn(CLOSED, truth)
        self.assertEqual({r["id"] for one in rows.values() for r in one["rows"]}, set(truth))
        starts, miss = places(), []
        for n, one in rows.items():
            for r in one["rows"]:
                first, kind, spots = starts[r["id"]]
                at = 2 * (300 * n + r["from"] + np.arange(len(r["how"][0]))) - first
                found = opened(r)
                found[:, :, :2] += spots[at][:, None]
                marks = 14 if r["stick"] is None else 17
                self.assertEqual(r["stick"] is None, kind == "official")
                apart = np.linalg.norm(found - truth[r["id"]][at], axis=2)[:, :marks]
                miss.append(apart.ravel() * 12)
        self.assertLess(np.median(np.concatenate(miss)), 3)

    def test_a_record_without_clock_and_tally_gets_the_same_bodies(self) -> None:
        few = ("places", "movement", "paths", "shifts")
        head = {**HEAD, "parts": {name: HEAD["parts"][name] for name in few}}
        with patch.multiple(__name__, HEAD=head, PARTS={name: PARTS[name] for name in few}):
            files = told(1)[0]
        self.assertEqual(files, told(1)[0])

    def test_a_look_where_somebody_stood_before_them_is_not_theirs(self) -> None:
        rows = [{"from": 597, "how": "swf"}, {"from": 0, "how": "-ws"}]
        looks = np.array([[at / 10, at] for at in (59.7, 59.8, 59.9, 60.0, 60.1, 60.2)]) * [10, 1]
        self.assertEqual(_clear([0, 1], rows, looks)[:, 1].tolist(), [59.7, 60.2])

    def test_more_processors_write_the_same_bytes(self) -> None:
        one = told(1)[0]
        self.assertEqual(one, told(2)[0])
        self.assertEqual(one, told(4)[0])

    def test_the_files_are_filled_where_semaphores_are_refused(self) -> None:
        one = told(1)[0]
        with patch("_multiprocessing.SemLock", side_effect=PermissionError) as refused:
            self.assertEqual(told(2)[0], one)
        refused.assert_not_called()

    def test_nothing_in_the_film_program_asks_for_a_semaphore(self) -> None:
        video = Path(make.__file__).parents[3]
        asks = re.compile(
            r"ProcessPoolExecutor"
            r"|multiprocessing[\w.]* import .*\b(Pool|Manager|queues|synchronize)"
            r"|(context|multiprocessing|get_context\(.*\))\."
            r"(Barrier|BoundedSemaphore|Condition|Event|JoinableQueue|Lock|Manager|Pool|Queue|RLock"
            r"|Semaphore|SimpleQueue|Value|Array)\b"
        )
        for folder in ("processor", "vision", "reviewer", "livebarn"):
            for file in (video / folder).rglob("*.py"):
                with self.subTest(file=file.name):
                    self.assertIsNone(asks.search(file.read_text()))

    def test_pieces_read_beside_each_other_are_kept_in_their_order(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path, short = Path(folder) / "0.mp4", Path(folder) / "1.mp4"
            drawn(path)
            short.write_bytes(path.read_bytes()[:3000])
            pieces = [(n, 2.0 * n, short if n == 2 else path, ticks((3,))) for n in range(6)]

            def run() -> tuple[list[tuple[int, int | str]], list[bytes], list[int]]:
                told: list[tuple[int, int | str]] = []
                taken: list[int] = []
                ahead = []

                def brought():
                    for piece in pieces:
                        taken.append(piece[0])
                        yield piece

                with game(2) as bodies:
                    for index, tell in bodies.look_each(brought()):
                        ahead.append(len(taken) - len(told))
                        try:
                            told.append((index, tell()))
                        except VisionError as error:
                            told.append((index, error.code))
                    return told, [look.tobytes() for look in bodies.looks[3]], ahead

            with patch.object(chip, "HERE", False):
                one = run()
            on_chip(self, StandIn())
            three = run()
        self.assertEqual(one[0], [(n, "invalid_video" if n == 2 else 10) for n in range(6)])
        self.assertEqual(three[:2], one[:2])
        self.assertEqual(len(one[1]), 50)
        self.assertEqual(one[2], [1] * 6)
        self.assertEqual(max(three[2]), 4)

    def test_another_least_chance_is_another_make(self) -> None:
        with game(1) as one, game(1, use=USE._replace(seen=0.7)) as two:
            self.assertNotEqual(one.made["make"], two.made["make"])

    def test_the_make_stands_for_every_file_of_the_folder(self) -> None:
        folder = Path(make.__file__).parent
        known = {folder / "__init__.py", USUAL_FILE}  # The usual file goes in by its own.
        self.assertEqual(
            {folder / name for name in make._FILL},
            {*folder.glob("*.py"), *folder.glob("*.json")} - known,
        )

    def test_every_other_end_has_a_fixed_word(self) -> None:
        good = network()
        with self.assertRaisesRegex(VisionError, "^unknown_rink$"):
            game(1, known=[])
        with self.assertRaisesRegex(VisionError, "^invalid_model$"):
            game(1, Model(good.data, "0" * 64))
        with self.assertRaisesRegex(VisionError, "^invalid_model$"):
            game(1, use=None)  # `weights.json` does not know this network.
        with tempfile.TemporaryDirectory() as folder, game(1) as bodies:
            path = Path(folder) / "0.mp4"
            drawn(path)
            self.assertEqual(bodies.look(0, 0, path, b"[]"), 0)
            with self.assertRaisesRegex(VisionError, "^invalid_map$"):
                bodies.look(0, 0, path, b"{}")
            self.assertEqual(bodies.look(0, 0, path, ticks((3, CLOSED))), 10)
            self.assertEqual(set(bodies.looks), {3})
            path.write_bytes(path.read_bytes()[:3000])
            with self.assertRaisesRegex(VisionError, "^invalid_video$"):
                bodies.look(0, 0, path, ticks((3,)))
            # The tiny network finds nobody whole: no body, and so no file.
            bodies.looks.clear()
            with self.assertRaisesRegex(VisionError, "^no_bodies$"):
                bodies.finish()

    def test_too_many_at_once_leave_out_officials_and_the_least_seen(self) -> None:
        with game(1) as bodies:
            one = Written(
                0,
                np.zeros((4, 57), np.int64),
                np.full((4, 20), ord("f"), np.uint8),
                np.full((4, 20), ord("5"), np.uint8),
                True,
            )
            done = dict.fromkeys(range(1, 44), one)
            files = bodies._files(done, list(range(1, 44)))
        self.assertEqual(len(files), bodies.made["files"])
        rows = json.loads(gzip.decompress(files[0]))["rows"]
        self.assertEqual([r["id"] for r in rows], list(range(1, 41)))


if __name__ == "__main__":
    unittest.main()
