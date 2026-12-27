"""One place for the puck at every moment of play, on drawn skaters. No film."""

import unittest

import numpy as np
from vision.record.everywhere import Track, everywhere, play
from vision.record.puck import Moment

RINK = {
    "length": 200,
    "width": 85,
    "goals": [[11, 42.5], [189, 42.5]],
    "dots": sorted(
        [[100, 42.5]] + [[x, y] for x in (31, 80, 120, 169) for y in (20.5, 64.5)],
    ),
}
MOMENTS = 300


def tracks(n=10, size=MOMENTS):
    """Skaters who circle, five of a side."""
    t = np.arange(size) / 10
    return [
        Track(
            i + 1,
            0,
            30 + 14 * i + 8 * np.cos(t / 2 + i),
            30 + 2 * i + 12 * np.sin(t / 2 + i),
            i % 2,
        )
        for i in range(n)
    ]


def seen(x, y, how="s"):
    return Moment(x, y, how, 0.9, 0.1, ((1, 0.8),), 12.0 if how == "s" else None)


def at(way):
    return np.array([[m.x, m.y] if m else [np.nan, np.nan] for m in way])


class EverywhereTest(unittest.TestCase):
    def test_every_moment_of_play_has_one_place_and_seen_places_stay(self):
        way = [None] * MOMENTS
        for t in (*range(20, 40), *range(200, 220)):
            way[t] = seen(-20 + t / 20, 5.0)
        way[120] = seen(0.0, 0.0, "h")
        out = everywhere(way, tracks(), RINK)
        self.assertEqual(len(out), MOMENTS)
        self.assertNotIn(None, out)
        self.assertEqual({m.how for m in out}, {"s", "w"})
        for t in (*range(20, 40), *range(200, 220)):
            self.assertIs(out[t], way[t])
        worked = [m for m in out if m.how == "w"]
        self.assertTrue(all(0 <= m.sure <= 1 and 0 <= m.free <= 1 for m in worked))
        self.assertTrue(all(m.speed is None for m in worked))
        self.assertTrue(all(i in range(1, 11) and p >= 0.1 for m in worked for i, p in m.who))
        steps = np.hypot(*np.diff(at(out), axis=0).T)
        self.assertLess(steps.max(), 12.1)
        x, y = at(out).T
        self.assertTrue((np.abs(x) <= 100).all() and (np.abs(y) <= 42.5).all())

    def test_without_a_sighting_everything_is_faint(self):
        out = everywhere([None] * MOMENTS, tracks(), RINK)
        self.assertTrue(all(m.how == "w" and m.sure < 0.75 for m in out))

    def test_it_works_without_skaters_and_on_very_little(self):
        self.assertEqual(everywhere([], [], RINK), [])
        self.assertEqual(everywhere([None] * 3, [], RINK), [None] * 3)
        self.assertEqual(len(everywhere([None] * 45, [], RINK)), 45)

    def test_between_plays_there_is_nothing_unless_it_was_seen(self):
        size = 600
        t = np.arange(size)
        # From second 20 two skaters stand at the middle dot and the rest wait.
        still = [
            Track(i + 1, 0, np.full(size, x), np.full(size, y), side)
            for i, (x, y, side) in enumerate(
                [
                    (97, 42.5, 0),
                    (103, 42.5, 1),
                    (90, 20, 0),
                    (110, 65, 1),
                    (80, 60, 0),
                    (120, 25, 1),
                ]
            )
        ]
        for i, track in enumerate(still):
            moving = t < 200
            x = np.where(moving, track.x + 25 * np.sin(t / 8 + i), track.x)
            still[i] = track._replace(x=x)
        on, drops = play(still, size, RINK)
        self.assertEqual(len(drops), 1)
        off = np.flatnonzero(~on)
        self.assertGreater(len(off), 0)
        way = [None] * size
        way[off[5]] = seen(40.0, 0.0)
        out = everywhere(way, still, RINK)
        self.assertEqual([t for t in off if out[t] is not None and t != drops[0][0]], [off[5]])


if __name__ == "__main__":
    unittest.main()
