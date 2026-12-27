"""The puck's path on made-up play, where its true place is known at every moment."""

from __future__ import annotations

import math
import unittest
from dataclasses import dataclass

import numpy as np
from vision.record.puck import Moment, People, Places, find, worth_showing
from vision.rinkmap import Camera

LONG, WIDE = 100.0, 42.5
GOAL = 89.0
# A camera above the middle of the near boards, as most of ours hang.
CAMERA = Camera(0.0, -48.0, 15.0, 0.0, 0.0, 0.0, 0.00082, 700.0, 1920.0)
# Wrong places at the skaters and on open ice, and how often a puck in sight is found: as many
# as our small finder and the public one, enlarged twice, give on our film. "same": both say it.
RATES = {"own": (13.0, 36.0, 0.88), "two": (4.6, 11.0, 0.88), "same": (1.0, 0.6, 0.0)}


@dataclass
class Play:
    seen: list[Places | None]
    second: list[Places | None]
    people: list[People]
    truth: np.ndarray  # Feet, not a number while play is dead.
    visible: np.ndarray  # A careful person could see it.
    holder: np.ndarray  # Path id, -1 when free.
    stops: list[tuple[int, int]]
    starts: dict[int, tuple[float, float]]


def inside(x: float, y: float, margin: float = 0.0) -> bool:
    dx, dy = max(0.0, abs(x) - (LONG - 28)), max(0.0, abs(y) - (WIDE - 28))
    return math.hypot(dx, dy) <= 28 + margin


def pushed_in(x: float, y: float, margin: float) -> tuple[float, float, np.ndarray | None]:
    """Back inside the boards, with the direction the boards push."""
    cx = math.copysign(min(abs(x), LONG - 28), x)
    cy = math.copysign(min(abs(y), WIDE - 28), y)
    d = np.array([x - cx, y - cy])
    far = float(np.hypot(*d))
    if far <= 28 - margin:
        return x, y, None
    out = d / far
    return cx + out[0] * (28 - margin), cy + out[1] * (28 - margin), -out


class Game:
    """Ten skaters, two goalies and two officials around a puck that is carried, passed, shot,
    lost, fought for at the boards, frozen and dropped again."""

    def __init__(self, rng: np.random.Generator) -> None:
        self.rng = rng
        self.at = np.concatenate(
            [
                rng.uniform([-60, -35], [60, 35], (10, 2)),
                [[-86, 0], [86, 0]],
                rng.uniform([-50, -38], [50, 38], (2, 2)),
            ]
        )
        self.v = np.zeros((14, 2))
        self.side = np.array([0] * 5 + [1] * 5 + [0, 1, 2, 2])
        self.top = rng.uniform(17, 29, 14)
        self.home = rng.normal(0, [26, 16], (14, 2))
        self.puck, self.pv = np.zeros(2), np.zeros(2)
        self.holder, self.aim, self.left = -1, -1, 0.0
        self.mode, self.dead = "free", 0
        self.swing = 0.0
        self.blade = rng.choice([-1.0, 1.0], 14)

    def step(self) -> None:
        rng, dt = self.rng, 0.1
        goal = self.puck + self.home
        chase = np.argsort(np.hypot(*(self.at[:10] - self.puck).T))
        for i in chase[:3] if self.holder < 0 else chase[1:3]:
            goal[i] = self.puck + self.pv * 0.4
        if self.holder >= 0:
            side = self.side[self.holder]
            goal[self.holder] = np.array([GOAL * (1 - 2 * side), rng.normal(0, 14)])
        goal[10], goal[11] = [-86, self.puck[1] * 0.08], [86, self.puck[1] * 0.08]
        want = (goal - self.at) * 1.1
        n = np.hypot(*want.T) + 1e-9
        want *= np.minimum(1, self.top / n)[:, None]
        if self.dead:
            want *= 0.35
        self.v += (want - self.v) * 1.7 * dt + rng.normal(0, 2.4, (14, 2)) * (np.arange(14) != 10)[
            :, None
        ] * (np.arange(14) != 11)[:, None]
        self.at += self.v * dt
        for i in range(14):
            self.at[i, 0], self.at[i, 1], push = pushed_in(*self.at[i], 1.6)
            if push is not None:
                self.v[i] -= min(0, float(self.v[i] @ push)) * push
        self.home[rng.random(14) < 0.01] = rng.normal(0, [26, 16])
        if self.dead:
            self.dead -= 1
            if not self.dead:
                self.puck = np.array(
                    [rng.choice([-69.0, -20.0, 0.0, 20.0, 69.0]), rng.choice([-22.0, 22.0])]
                )
                if self.puck[0] == 0:
                    self.puck[1] = 0
                self.pv, self.mode, self.holder = rng.normal(0, 12, 2), "free", -1
                for k, i in enumerate((0, 5)):
                    self.at[i], self.v[i] = self.puck + [3 * (2 * k - 1), 0], 0
            return
        getattr(self, self.mode)(dt)

    def stick(self, i: int) -> np.ndarray:
        speed = float(np.hypot(*self.v[i]))
        way = self.v[i] / speed if speed > 2 else np.array([1.0 - 2 * self.side[i], 0.0])
        across = np.array([-way[1], way[0]])
        return self.at[i] + way * 2.8 + across * (1.3 * self.blade[i] + 1.1 * math.sin(self.swing))

    def take(self, i: int) -> None:
        self.mode, self.holder, self.left = "held", i, self.rng.exponential(1.5) + 0.2

    def held(self, dt: float) -> None:
        rng, i = self.rng, self.holder
        self.swing += rng.uniform(2, 14) * dt
        new = self.stick(i)
        new = np.array(pushed_in(*new, 0.3)[:2])
        self.pv = (new - self.puck) / dt
        step = float(np.hypot(*(new - self.puck)))
        self.puck = new if step < 2.5 else self.puck + (new - self.puck) * 2.5 / step
        self.left -= dt
        rival = np.hypot(*(self.at[:10] - self.puck).T)
        rival[self.side[:10] == self.side[i]] = 99
        if rival.min() < 3 and rng.random() < 0.04:
            self.fight() if rng.random() < 0.5 else self.take(int(rival.argmin()))
            return
        if self.left > 0:
            return
        kind, net = rng.random(), np.array([GOAL * (1 - 2 * self.side[i]), 0.0])
        self.holder = -1
        if kind < 0.16 and abs(net[0] - self.puck[0]) < 75:
            self.shoot(net + [0, rng.normal(0, 3)], rng.uniform(55, 115))
        elif kind < 0.72:
            mates = [j for j in range(10) if self.side[j] == self.side[i] and j != i]
            j = int(rng.choice(mates))
            pace = rng.uniform(28, 72)
            time = float(np.hypot(*(self.at[j] - self.puck))) / pace
            self.shoot(self.at[j] + self.v[j] * time + rng.normal(0, 2.5, 2), pace)
            self.aim = j
        elif kind < 0.86:
            self.shoot(np.array([net[0] * 1.1, rng.choice([-38, 38])]), rng.uniform(40, 80))
        else:
            self.fight()

    def shoot(self, to: np.ndarray, pace: float) -> None:
        d = to - self.puck
        self.pv = d / (np.hypot(*d) + 1e-6) * pace
        self.mode, self.holder, self.aim = "free", -1, -1

    def fight(self) -> None:
        self.mode, self.left, self.holder = "scrum", self.rng.uniform(0.5, 3), -1
        self.pv = self.rng.normal(0, 6, 2)

    def scrum(self, dt: float) -> None:
        self.puck = self.puck + self.pv * dt
        self.pv = self.pv * 0.8 + self.rng.normal(0, 2.5, 2)
        self.puck = np.array(pushed_in(*self.puck, 0.3)[:2])
        self.left -= dt
        if self.left <= 0:
            self.take(int(np.hypot(*(self.at[:10] - self.puck).T).argmin()))

    def free(self, dt: float) -> None:
        rng = self.rng
        for _ in range(4):
            before = self.puck.copy()
            self.puck = self.puck + self.pv * dt / 4
            x, y, push = pushed_in(*self.puck, 0.2)
            if push is not None:
                self.puck = np.array([x, y])
                self.pv = (self.pv - 1.55 * float(self.pv @ push) * push) * 0.85
            crossed = (abs(before[0]) - GOAL) * (abs(self.puck[0]) - GOAL) < 0
            if crossed and abs(self.puck[1]) < 4 and np.hypot(*self.pv) > 30:
                if rng.random() < 0.45:
                    self.whistle()
                else:
                    self.pv = rng.normal(0, 16, 2) - [math.copysign(18, self.puck[0]), 0]
                return
            pace = float(np.hypot(*self.pv))
            reach = np.hypot(*(self.at[:12] - self.puck).T)
            for i in np.flatnonzero(reach < 3.4):
                easy = 0.55 if i == self.aim else 0.35 if pace < 20 else 0.09
                if rng.random() < easy * 0.6:
                    if i >= 10:
                        self.whistle() if rng.random() < 0.5 else self.shoot(
                            self.puck + rng.normal(0, 20, 2), 40
                        )
                    else:
                        self.take(int(i))
                    return
        self.pv *= max(0.0, 1 - 3.0 * dt / (np.hypot(*self.pv) + 1e-6))

    def whistle(self) -> None:
        self.dead, self.holder = int(self.rng.integers(60, 180)), -1


def low(rng: np.random.Generator, who: str) -> float:
    """The score of a wrong place. Most of ours score low, the public one tells them less apart."""
    return float(0.2 + rng.exponential(0.045) if who == "own" else 0.1 + rng.gamma(2.2, 0.095))


class Fakes:
    """Wrong places of one finder, or of both at once, in runs as on film."""

    def __init__(self, rng: np.random.Generator, who: str, strange: float) -> None:
        self.rng, self.who = rng, who
        self.at_skater, self.open, _ = RATES[who]
        self.at_skater *= 0.05 * self.vary(strange)
        self.open *= 0.08 * self.vary(strange)
        self.runs = [[0, 0.0, 0.0, 0.0, 0.0] for _ in range(28)]

    def vary(self, strange: float) -> float:
        return float(np.exp(self.rng.normal(0, 0.25 + strange)))

    def look(self, at: np.ndarray, v: np.ndarray) -> list[tuple[float, float, float, float]]:
        """x, y, our score, the other's score."""
        rng, rows = self.rng, []
        ours = "own" if self.who != "two" else "two"
        for k, run in enumerate(self.runs):
            i = k // 2
            if run[0] <= 0 and rng.random() < self.at_skater * 0.33:
                r, a = rng.uniform(0.3, 1.6), rng.uniform(0, 6.3)
                if k % 2 == 0:
                    r, a = 3.2, math.atan2(v[i, 1], v[i, 0]) + rng.normal(0, 0.5)
                run[:] = [1 + rng.geometric(0.28), r * math.cos(a), r * math.sin(a)]
                run += [low(rng, ours), low(rng, "two")]
            if run[0] > 0:
                run[0] -= 1
                if rng.random() < 0.8:
                    x, y = at[i] + run[1:3] + rng.normal(0, 0.45, 2)
                    rows.append((x, y, *(z + rng.normal(0, 0.05) for z in run[3:])))
        for _ in range(rng.poisson(self.open)):
            x, y = rng.uniform(-95, 95), rng.uniform(-40, 40)
            rows.append((x, y, low(rng, ours) - 0.02, 0.08 + rng.gamma(1.6, 0.08)))
        return rows


def play(seed: int, seconds: float, strange: float = 0.0) -> Play:
    """strange: how far the wrong and missing places depart from the usual rates."""
    rng = np.random.default_rng(seed)
    game = Game(rng)
    for _ in range(60):
        game.step()
    fakes = {who: Fakes(rng, who, strange) for who in RATES}
    # Marks on the ice and the boards that answer again and again, some to both.
    spots = [
        (*rng.uniform([-90, -40], [90, 40]), rng.uniform(0.3, 0.95), *rng.uniform(0.28, 0.55, 2))
        for _ in range(rng.poisson(2.5))
    ]
    told = [rng.choice(["own", "two", "same"]) for _ in spots]
    catch = {w: RATES[w][2] * min(1.1, fakes[w].vary(strange) ** 0.4) for w in ("own", "two")}
    good = rng.normal(0.45, 0.03, 2)
    seen, second, people, truth, visible, holder = [], [], [], [], [], []
    stops, starts = [], {}
    clear, mood, luck = rng.random(), 0.0, np.zeros(2)
    ids, lost, fresh, was_dead = np.arange(1, 15), np.zeros(14, int), 100, 0
    for t in range(int(seconds * 10)):
        game.step()
        if game.dead and not was_dead:
            stops.append((t, t))
        if game.dead:
            stops[-1] = (stops[-1][0], t)
        if was_dead and not game.dead:
            starts[t] = (float(game.puck[0]), float(game.puck[1]))
        was_dead = game.dead
        at, puck = game.at, game.puck
        # In sight? Bodies in front of it, the near boards, a stick or a skate, its speed.
        u, v = CAMERA.picture(puck[:1], puck[1:])
        fu, fv = CAMERA.picture(at[:, 0], at[:, 1])
        tall = 6.0 / (np.hypot(at[:, 0] - CAMERA.x, at[:, 1] - CAMERA.y) * CAMERA.pixel)
        cover = (np.abs(fu - u) < 0.19 * tall) & (v < fv - 0.02 * tall) & (v > fv - tall)
        cover &= at[:, 1] < puck[1]
        clear = 0.9 * clear + 0.1 * rng.random() if rng.random() < 0.9 else rng.random()
        close = float(np.hypot(*(at - puck).T).min())
        hard = 0.42 if close < 4 else 0.12
        hard = 0.62 if game.holder >= 0 else 0.5 if game.mode == "scrum" else hard
        hard += 0.15 * (float(np.hypot(*game.pv)) > 75) + 0.12 * (puck[1] > 25)
        can = not game.dead and not cover.any() and puck[1] > -WIDE + 2.4 and clear > hard - 0.12
        visible.append(can)
        truth.append([np.nan, np.nan] if game.dead else puck.copy())
        # What each finder says. A hard picture is hard for both.
        rows: dict[str, list[tuple[float, float, float]]] = {"own": [], "two": []}
        luck = 0.7 * luck + rng.normal(0, 0.5) + rng.normal(0, 0.5, 2)
        mood = 0.8 * mood + rng.normal(0, 0.6)
        off = 0.25 + 0.004 * (puck[1] + 48)
        for k, who in enumerate(("own", "two")):
            if can and luck[k] < 1.7 * (catch[who] - 0.5):
                score = good[k] + 0.07 * mood + rng.normal(0, 0.09)
                rows[who].append((*(puck + rng.normal(0, off, 2)), score))
            rows[who] += [r[:3] for r in fakes[who].look(at, game.v)]
        for x, y, one, two in fakes["same"].look(at, game.v):
            rows["own"].append((x, y, one))
            rows["two"].append((*(np.array([x, y]) + rng.normal(0, 0.3, 2)), two))
        for (x, y, often, one, two), who in zip(spots, told, strict=True):
            if rng.random() < often:
                for name, score in (("own", one), ("two", two)):
                    if who in (name, "same"):
                        place = np.array([x, y]) + rng.normal(0, 0.12, 2)
                        rows[name].append((*place, score + rng.normal(0, 0.05)))
        for who, least, out in (("own", 0.2, seen), ("two", 0.1, second)):
            kept = [r for r in rows[who] if r[2] >= least and inside(r[0], r[1], 1)]
            a = np.array(kept, float).reshape(-1, 3)
            out.append(Places(a[:, 0], a[:, 1], np.minimum(a[:, 2], 0.95)))
        # The skaters as our record has them.
        lost = np.maximum(0, lost - 1)
        gone = rng.random(14) < 0.006
        lost[gone] = rng.integers(3, 25, int(gone.sum()))
        ids = np.where(rng.random(14) < 0.004, fresh + np.arange(14), ids)
        fresh += 14
        ok = lost == 0
        place, pace = at + rng.normal(0, 0.5, (14, 2)), game.v + rng.normal(0, 1.5, (14, 2))
        people.append(People(ids[ok], *place[ok].T, *pace[ok].T))
        holder.append(int(ids[game.holder]) if game.holder >= 0 else -1)
    return Play(
        seen, second, people, np.array(truth), np.array(visible), np.array(holder), stops, starts
    )


def near(m: Moment, x: float, y: float) -> float:
    return math.hypot(m.x - x, m.y - y)


def quiet(seconds: float, at: np.ndarray, v: np.ndarray) -> list[People]:
    """Skaters that move evenly, ids from 1."""
    ids = np.arange(1, len(at) + 1)
    return [People(ids, *(at + v * t / 10).T, *v.T.astype(float)) for t in range(int(seconds * 10))]


def spot(*points: tuple[float, float, float]) -> Places:
    a = np.array(points, float).reshape(-1, 3)
    return Places(a[:, 0], a[:, 1], a[:, 2])


class PuckPath(unittest.TestCase):
    def setUp(self) -> None:
        self.at = np.array([[-20.0, 0.0], [20.0, 10.0], [0.0, -25.0], [50.0, 0.0]])

    def test_a_pass_is_followed_and_a_standing_spot_is_not(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        paint = (60.0, -20.0, 0.6)
        seen = [spot((-17 + 0.55 * t, 0.15 * t, 0.45), paint) for t in range(60)]
        # Both say it: seen. One alone: a hint, without a speed.
        for second, how in ((seen, "s"), (None, "h"), ([spot()] * 60, "h")):
            way, _ = find(seen, people, second=second)
            for t in range(5, 55):
                m = way[t]
                assert m is not None
                self.assertLess(near(m, -17 + 0.55 * t, 0.15 * t), 1.5)
                self.assertEqual(m.how, how)
                self.assertEqual(m.speed is None, how == "h")
                self.assertGreater(m.sure, 0.4)

    def test_two_finders_that_say_different_places_have_not_seen_it(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        one = [spot((-17 + 0.55 * t, 0.15 * t, 0.45)) for t in range(60)]
        two = [spot((60 - 0.4 * t, -20.0, 0.45)) for t in range(60)]
        way, _ = find(one, people, second=two)
        self.assertNotIn("s", [m.how for m in way if m])
        # They need not blink together: each sees it in every other picture.
        left = [p if t % 2 else spot() for t, p in enumerate(one)]
        right = [spot() if t % 2 else p for t, p in enumerate(one)]
        way, _ = find(left, people, second=right)
        self.assertEqual({m.how for m in way[5:55] if m}, {"s"})

    def test_a_short_gap_is_worked_out_and_a_long_one_is_less_sure(self) -> None:
        people = quiet(8, self.at, np.zeros((4, 2)))
        line = lambda t: (-60 + 1.5 * t, -30 + 0.4 * t)
        short = [spot() if 38 < t < 42 else spot((*line(t), 0.5)) for t in range(80)]
        way, _ = find(short, people, second=short)
        m = way[40]
        assert m is not None
        self.assertEqual((m.how, m.sure), ("w", 0.5))
        self.assertLess(near(m, *line(40)), 2)
        long = [spot() if t > 40 else spot((*line(t), 0.5)) for t in range(80)]
        way, _ = find(long, people, second=long)
        sure = [m.sure if m else 0.0 for m in way]
        self.assertGreaterEqual(sure[30], 0.9)
        self.assertLess(max(sure[55:]), 0.7)
        self.assertFalse({m.how for m in way[45:] if m} & {"s", "h"})

    def test_a_puck_that_goes_out_of_sight_beside_a_skater_goes_with_him(self) -> None:
        v = np.array([[14.0, 0.0], [0, 0], [0, 0], [0, 0]])
        people = quiet(4, self.at, v)
        seen = [spot((-17 + 1.4 * t, 0.5, 0.5)) if t < 18 or t > 27 else spot() for t in range(40)]
        way, _ = find(seen, people)
        m = way[23]
        assert m is not None
        self.assertLess(m.free, 0.5)
        self.assertLess(near(m, -17 + 1.4 * 23, 0.5), 3)
        # Who had a puck nobody saw is not told.
        self.assertEqual(m.who, ())
        both = find(seen, people, second=seen)[0][10]
        assert both is not None
        self.assertEqual((both.how, both.who[0][0]), ("s", 1))

    def test_a_find_its_own_picture_barely_bears_out_is_not_seen(self) -> None:
        v = np.array([[14.0, 0.0], [0, 0], [0, 0], [0, 0]])
        people = quiet(4, self.at, v)
        seen = [spot((-17 + 1.4 * t, 0.5, 0.5)) if t < 18 or t > 27 else spot() for t in range(40)]
        # A weak place where the skater's hidden puck would be anyway.
        seen[23] = spot((-17 + 1.4 * 23, 0.5, 0.3))
        way, _ = find(seen, people, second=seen)
        m = way[23]
        assert m is not None
        self.assertNotEqual(m.how, "s")

    def test_the_boards_bend_its_way(self) -> None:
        people = quiet(4, self.at, np.zeros((4, 2)))
        y = [20 + 1.3 * t if t <= 17 else 42.1 - 1.0 * (t - 17) for t in range(40)]
        seen = [spot((-60 + 2 * t, y[t], 0.5)) for t in range(40)]
        _, bends = find(seen, people, second=seen)
        self.assertTrue([b for b in bends if b.why == "board" and abs(b.at - 17) <= 2])

    def test_no_place_while_play_is_dead(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        seen = [spot((10.0 + 0.3 * t, 0, 0.5)) for t in range(60)]
        way, _ = find(seen, people, stops=[(20, 39)], second=seen)
        self.assertTrue(all(m is None for m in way[20:40]))
        self.assertIsNotNone(way[40])

    def test_a_known_spot_guides_and_is_never_seen(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        known = {30: (50.0, 2.0)}
        way, _ = find([spot()] * 60, people, second=[spot()] * 60, known=known)
        m = way[30]
        assert m is not None
        self.assertEqual({m.how for m in way if m}, {"f"})
        self.assertLess(near(m, 50, 2), 4)
        # What a finder has there is not given up for it.
        seen = [spot((-17 + 0.55 * t, 0.0, 0.45)) for t in range(60)]
        way, _ = find(seen, people, second=seen, known=known)
        m = way[30]
        assert m is not None
        self.assertEqual(m.how, "s")
        self.assertLess(near(m, -17 + 0.55 * 30, 0), 1.5)
        self.assertEqual(find([], [], known={0: (0.0, 0.0)}), ([], []))

    def test_no_surer_than_film_bore_out(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        seen = [spot((-17 + 0.55 * t, 0.0, 0.6)) for t in range(60)]
        for second, how, most in ((seen, "s", 0.9), ([spot()] * 60, "h", 0.45), (None, "h", 0.58)):
            way, _ = find(seen, people, second=second)
            self.assertEqual(max(m.sure for m in way if m and m.how == how), most)
            self.assertGreaterEqual(sum(m is not None for m in worth_showing(way)), 58)

    def test_places_six_feet_apart_have_not_seen_it(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        one = [spot((-17 + 0.55 * t, 0.0, 0.45)) for t in range(60)]
        two = [spot((-17 + 0.55 * t, -6.0, 0.45)) for t in range(60)]
        way, _ = find(one, people, second=two)
        self.assertNotIn("s", [m.how for m in way if m])

    def test_a_path_that_is_long_filled_in_confirms_nothing(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        seen = [spot((-17 + 0.55 * t, 0.0, 0.6)) for t in range(60)]
        # The other finder misses two moments, then four.
        for missed, between in ((2, {"s"}), (4, {"h"})):
            second = [spot() if 25 <= t < 25 + missed else p for t, p in enumerate(seen)]
            way, _ = find(seen, people, second=second)
            self.assertEqual({m.how for m in way[25 : 25 + missed] if m}, between)

    def test_only_what_is_seen_has_a_speed(self) -> None:
        people = quiet(10, self.at, np.zeros((4, 2)))
        seen = [spot((-60 + 1.2 * t, -10.0, 0.45)) for t in range(100)]
        second = [p if 50 <= t <= 54 else spot() for t, p in enumerate(seen)]
        way, _ = find(seen, people, second=second)
        with_speed = [t for t, m in enumerate(way) if m and m.speed is not None]
        self.assertTrue(set(with_speed) <= {51, 52, 53}, with_speed)

    def test_no_speed_is_read_round_a_corner(self) -> None:
        people = quiet(4, self.at, np.zeros((4, 2)))
        x = [(-60 + 3.0 * t, -30.0) if t <= 20 else (0.0, -30 + 3.0 * (t - 20)) for t in range(40)]
        seen = [spot((*at, 0.6)) for at in x]
        way, _ = find(seen, people, second=seen)
        m, straight = way[20], way[10]
        assert m is not None and straight is not None
        self.assertEqual((m.how, m.speed), ("s", None))
        self.assertIsNotNone(straight.speed)

    def test_a_long_gap_is_not_worked_out(self) -> None:
        people = quiet(8, self.at, np.zeros((4, 2)))
        line = [spot((-60 + 1.5 * t, -30 + 0.4 * t, 0.5)) for t in range(80)]
        seen = [spot() if 30 < t < 46 else p for t, p in enumerate(line)]
        way, _ = find(seen, people, second=seen)
        self.assertNotIn("w", [m.how for m in way[31:46] if m])

    def test_what_is_not_a_number_is_left_out(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        seen = [spot((-17 + 0.55 * t, 0.0, 0.45)) for t in range(60)]
        clean = [m.how for m in find(seen, people, second=seen)[0] if m]
        bad = list(seen)
        bad[30] = spot((-17 + 0.55 * 30, 0.0, 0.45), (0.0, 0.0, math.nan), (math.inf, 0, 0.5))
        odd = list(people)
        odd[20] = People(people[20].ids, *(np.full(4, math.nan) for _ in range(4)))
        way, _ = find(bad, odd, second=bad)
        self.assertEqual([m.how for m in way if m], clean)

    def test_the_puck_is_always_on_the_ice(self) -> None:
        at = np.array([[0.0, 52.0], [99.0, 41.0]])
        people = quiet(4, at, np.zeros((2, 2)))
        out = [spot((-30.0 + t, 52.0, 0.9)) for t in range(40)]
        for seen in (out, [spot()] * 40):
            way, _ = find(seen, people, second=seen)
            self.assertTrue(all(inside(m.x, m.y, 0.01) for m in way if m))
            self.assertFalse({m.how for m in way if m} & {"s", "h"})

    def test_a_break_in_the_film_ends_the_path(self) -> None:
        people = quiet(8, self.at, np.zeros((4, 2)))
        seen: list[Places | None] = [spot((-60 + 1.5 * t, 0.0, 0.5)) for t in range(80)]
        cut = [None if 30 <= t < 40 else p for t, p in enumerate(seen)]
        way, _ = find(cut, people, second=cut)
        self.assertEqual(way[30:40], [None] * 10)
        new = [
            q if t < 40 else People(q.ids + 50, q.x, q.y, q.vx, q.vy) for t, q in enumerate(people)
        ]
        way, _ = find(seen, new, second=seen)
        self.assertEqual([t for t, m in enumerate(way) if m and m.begins], [40])

    def test_one_empty_look_is_no_break_and_the_puck_still_may_not_jump(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        nobody = People(*(np.zeros(0, dtype=np.int64), *np.zeros((4, 0))))
        people[30] = nobody
        seen = [spot((-21.0, -10.0, 0.6) if t < 30 else (10.0, 15.0, 0.6)) for t in range(60)]
        way, _ = find(seen, people, second=seen)
        self.assertEqual([t for t, m in enumerate(way) if m and m.begins], [])
        shown = worth_showing(way)
        self.assertFalse(shown[29] is not None and shown[30] is not None)
        # Nor across a whistle, which is no break in the film.
        way, _ = find(seen, people, second=seen, stops=[(30, 30)])
        self.assertEqual([t for t, m in enumerate(way) if m and m.begins], [])
        shown = worth_showing(way)
        self.assertFalse(shown[29] is not None and shown[31] is not None)

    def test_a_break_takes_fewer_than_half_going_on(self) -> None:
        people = quiet(6, self.at, np.zeros((4, 2)))
        nobody = People(*(np.zeros(0, dtype=np.int64), *np.zeros((4, 0))))
        seen = [spot((-17 + 0.55 * t, 0.0, 0.5)) for t in range(60)]
        for new, begins in ((2, []), (3, [31])):
            ids = [q.ids + 50 * (np.arange(4) < new) for q in people]
            cut = [
                q if t < 30 else People(ids[t], q.x, q.y, q.vx, q.vy) for t, q in enumerate(people)
            ]
            cut[30] = nobody  # Compared across it.
            way, _ = find(seen, cut, second=seen)
            self.assertEqual([t for t, m in enumerate(way) if m and m.begins], begins)

    def test_a_filled_in_place_is_never_written(self) -> None:
        people = quiet(8, self.at, np.zeros((4, 2)))
        seen = [spot() if t > 40 else spot((-60 + 1.5 * t, -30 + 0.4 * t, 0.5)) for t in range(80)]
        way, _ = find(seen, people, second=seen)
        self.assertTrue([m for m in way if m and m.how == "f" and m.weight and m.weight >= 0.5])
        self.assertNotIn("f", [m.how for m in worth_showing(way) if m])

    def test_what_is_shown_never_jumps(self) -> None:
        def at(x: float, sure: float) -> Moment:
            return Moment(x, 0.0, "h", sure, 1.0, (), None)

        way: list[Moment | None] = [at(k, 0.8) for k in range(5)]
        way += [at(40 + k, 0.7) for k in range(5)]
        shown = worth_showing(way)
        self.assertEqual([m is not None for m in shown], [True] * 5 + [False] * 5)
        # Nor over a gap: 4 ft to 41 ft in two tenths of a second.
        way = [at(4, 0.8)] * 3 + [None] + [at(41, 0.7)] * 3
        self.assertEqual([m is not None for m in worth_showing(way)], [True] * 3 + [False] * 4)
        # Two that go back and forth leave nothing between them.
        self.assertEqual(worth_showing([at(0, 0.6), at(40, 0.7), at(0, 0.6)]), [None] * 3)

    def test_nothing_seen_means_nothing_shown(self) -> None:
        people = quiet(5, self.at, np.zeros((4, 2)))
        for empty in ([None] * 50, [spot()] * 50):
            way, _ = find(empty, people)
            self.assertFalse(any(worth_showing(way)))
        self.assertEqual(find([], []), ([], []))
        nobody = People(*(np.zeros(0, dtype=np.int64), *np.zeros((4, 0))))
        find([spot((0, 0, 0.5))] * 20, [nobody] * 20)

    def test_on_made_up_play_what_is_shown_is_right_as_often_as_it_says(self) -> None:
        for both in (True, False):
            with self.subTest(both=both):
                self.count(both)

    def count(self, both: bool) -> None:
        sure, right, wrong, moments = [], [], 0, 0
        for seed in range(31, 37):
            game = play(seed, 40)
            second = game.second if both else None
            way, _ = find(game.seen, game.people, stops=game.stops, second=second)
            for m, (x, y) in zip(worth_showing(way), game.truth, strict=True):
                moments += 1
                if m is None or math.isnan(x):
                    continue
                reach = 6 if math.hypot(abs(x) - GOAL, y) < 10 else 3
                assert m.weight is not None
                sure.append(m.weight)
                right.append(near(m, x, y) <= reach)
                wrong += m.how == "s" and near(m, x, y) > 3
        # No filled-in place is shown, so a finder has to have it.
        self.assertGreater(len(sure), (0.2 if both else 0.14) * moments)
        self.assertGreater(np.mean(right), 0.7)
        self.assertLess(abs(np.mean(sure) - np.mean(right)), 0.1)
        self.assertLess(wrong / moments * 60, 4)


if __name__ == "__main__":
    unittest.main()
