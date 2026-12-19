"""Only an issued scout clip and actual same-input replay can permit an upgrade."""

from __future__ import annotations

import unittest
from copy import deepcopy

from processor import cache
from processor.report import CLIP_FIELDS
from reviewer.contract import Record


def proposal(key: str, start: float, source: int = 0) -> Record:
    return {
        "id": key,
        "inputIndex": source,
        "angle": "rink",
        "start": start,
        "end": start + 6,
        "at": start + 3,
        "frames": [{"at": start + i, "pts": i * 1000} for i in (0, 3, 5)],
        "timeBase": "1/1000",
    }


def publication(clip: Record) -> Record:
    return {k: clip[k] for k in CLIP_FIELDS}


def manifest(*parts: tuple[float, float]) -> Record:
    return {
        "version": 1,
        "seconds": 300,
        "parts": [{"start": start, "seconds": length} for start, length in parts],
    }


class RetentionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.offered = [proposal("review", 100), proposal("abstained", 210)]
        self.published = [publication(self.offered[0])]
        self.pending = [proposal("extra", 92)]
        self.replay = manifest((86, 10), (96, 10))
        self.sources = [0, 0]

    def selected(self) -> list[Record]:
        return cache.retained_candidates(
            self.pending, self.published, self.offered, self.replay, sources=self.sources
        )

    def test_contiguous_parts_one_source_in_rank_order_without_mutation(self) -> None:
        self.pending += [proposal("outside", 125), proposal("earlier", 86)]
        self.replay["lens"] = [1, 20.5, -1]
        before = deepcopy((self.pending, self.published, self.offered, self.replay, self.sources))
        self.assertEqual(self.selected(), [self.pending[0], self.pending[2]])
        self.assertEqual(
            (self.pending, self.published, self.offered, self.replay, self.sources), before
        )

    def test_mixed_flat_camera_never_extends_permission_to_another_source(self) -> None:
        self.replay["parts"][0]["plain"] = True
        self.assertEqual(self.selected(), [])  # marker without a mixed lens
        self.replay["lens"] = [0, 20, 0]
        self.sources = [0, 1]
        self.offered[0] = proposal("review", 86)
        self.published = [publication(self.offered[0])]
        self.pending = [proposal("early", 88), proposal("hidden", 88, 1), proposal("cross", 93)]
        self.assertEqual(self.selected(), [self.pending[0]])
        self.replay["parts"][0]["plain"] = 1
        self.assertEqual(self.selected(), [])

    def test_exact_context_edges_and_one_microsecond_outside(self) -> None:
        self.replay = manifest((36, 16), (155, 18))
        self.pending = [
            proposal("early", 39.999999),
            proposal("left", 40),
            proposal("right", 160),
            proposal("late", 160.000001),
        ]
        self.assertEqual(self.selected(), self.pending[1:3])

    def test_no_union_of_different_permissions_even_in_one_continuous_recording(self) -> None:
        # The first context ends at 166. The next begins at 164.
        self.offered.append(proposal("another", 224))
        self.published.append(publication(self.offered[-1]))
        self.replay = manifest((154, 10), (164, 2), (166, 10))
        self.sources = [0, 0, 0]
        self.pending = [proposal("left", 160), proposal("bridge", 162), proposal("right", 164)]
        self.assertEqual(self.selected(), [self.pending[0], self.pending[2]])

    def test_must_match_the_published_original_and_the_retained_input(self) -> None:
        self.sources = [1, 1]
        self.assertEqual(self.selected(), [])
        self.pending[0]["inputIndex"] = 1
        self.assertEqual(self.selected(), [])
        self.offered[0]["inputIndex"] = 1
        self.assertEqual(self.selected(), self.pending)
        for indices in ([1, 0], [0, 1]):
            self.sources = indices
            self.assertEqual(self.selected(), [])

    def test_no_missing_or_ambiguous_provenance(self) -> None:
        args = (self.pending, self.published, self.offered)
        self.assertEqual(cache.retained_candidates(*args, self.replay), [])
        self.assertEqual(cache.retained_candidates(*args, None, sources=[0, 0]), [])
        for sources in ([], [0], [0, 0, 0], [0, -1], [False, 0], [0, 12]):
            with self.subTest(sources=sources):
                self.assertEqual(cache.retained_candidates(*args, self.replay, sources=sources), [])
        for clip in (self.pending[0], self.offered[0]):
            for invalid in (None, False, 0.0, -1, 12):
                clip["inputIndex"] = invalid
                self.assertEqual(self.selected(), [])
            del clip["inputIndex"]
            self.assertEqual(self.selected(), [])
            clip["inputIndex"] = 0

    def test_unpublished_duplicate_or_changed_offers_do_not_grant_context(self) -> None:
        issued = self.published[0]
        for changed in (
            [],
            [issued, issued],
            [{**issued, "id": "missing"}],
            [{**issued, "inputIndex": 1}],
            [{**issued, "angle": "goalie"}],
            [{**issued, "at": 101}],
            [{**issued, "start": 99}],
            [{**issued, "end": 107}],
            [{**issued, "reads": []}],
        ):
            self.published = changed
            self.assertEqual(self.selected(), [])
        self.published = [issued]
        self.offered.append({**self.offered[0], "inputIndex": 1})
        self.assertEqual(self.selected(), [])
        self.offered.pop()
        self.pending = [proposal("not-reviewed", 212)]
        self.replay = manifest((205, 10), (215, 10))
        self.assertEqual(self.selected(), [])

    def test_rink_only_and_never_reoffer_a_reviewed_identifier(self) -> None:
        self.pending += [
            {**proposal("other", 91), "angle": "goalie"},
            {**proposal("unknown", 91), "angle": "follow"},
            proposal("review", 91),
            proposal("abstained", 91),
            proposal("duplicate", 92),
            proposal("duplicate", 93),
        ]
        self.assertEqual(self.selected(), self.pending[:1])
        self.published[0]["angle"] = self.offered[0]["angle"] = "goalie"
        self.assertEqual(self.selected(), [])

    def test_no_gap_or_overhang_even_between_sampled_stills(self) -> None:
        for parts in (
            ((86, 10), (96.000001, 10)),
            ((92.000001, 4), (96.000001, 4)),
            ((86, 10), (96, 1.999999)),
        ):
            self.replay = manifest(*parts)
            self.assertEqual(self.selected(), [])
        # Adding binary floats here would manufacture a tiny gap.
        self.replay = manifest((86.1, 9.1), (95.2, 5))
        self.assertEqual(self.selected(), self.pending)

    def test_movie_and_every_still_belong_to_the_same_vision_cut(self) -> None:
        clip = self.pending[0]
        clip["path"] = "vision/extra/clip.mp4"
        for i, frame in enumerate(clip["frames"], 1):
            frame["path"] = f"vision/extra/frame-{i}.jpg"
        self.assertEqual(self.selected(), self.pending)
        for path in ("vision/other/clip.mp4", "vision/extra/other.mp4", "../extra/clip.mp4"):
            self.pending = [clip | {"path": path}]
            self.assertEqual(self.selected(), [])
        for change in (
            {"path": "vision/other/frame-2.jpg"},
            {"path": "vision/extra/frame-3.jpg"},
            {"angle": "goalie"},
            {"inputIndex": 1},
        ):
            changed = deepcopy(clip)
            changed["frames"][1].update(change)
            self.pending = [changed]
            self.assertEqual(self.selected(), [])

    def test_no_unbounded_or_ambiguous_manifest(self) -> None:
        for bad in (
            {"version": True},
            {"version": 2},
            {"sources": [1, 1]},
            {"lens": [1, 2, float("nan")]},
            {"seconds": float("nan")},
            {"seconds": 105},
            {"seconds": 14401},
            {"parts": None},
            {"parts": [{"start": 86}, {"start": 96, "seconds": 10}]},
            manifest((96, 10), (86, 10)),
            manifest((86, 11), (96, 10)),
            manifest((86, 20.100001), (108, 10)),
            manifest((86, 20), (108, 0)),
            manifest((86, 20), (108, float("inf"))),
            manifest((86, 20), (108, True)),
            manifest((86, 20), (108.0000001, 2)),
        ):
            with self.subTest(bad=bad):
                replay = {**self.replay, **bad}
                self.assertEqual(
                    cache.retained_candidates(
                        self.pending, self.published, self.offered, replay, sources=self.sources
                    ),
                    [],
                )

    def test_every_still_and_native_exposure_must_fit_the_half_open_cut(self) -> None:
        original = self.pending[0]
        bad: Record
        for bad in (
            {"at": 98},
            {"start": float("nan")},
            {"end": False},
            {"end": 92},
            {"frames": []},
            {"frames": None},
            {"timeBase": "1/0"},
        ):
            self.pending = [{**original, **bad}]
            self.assertEqual(self.selected(), [])
        for i, field, value in (
            (0, "at", 91.999999),
            (1, "at", float("nan")),
            (1, "at", True),
            (2, "at", 98),
            (2, "at", 120),
            (2, "pts", 6001),
            (2, "pts", None),
        ):
            candidate = deepcopy(original)
            candidate["frames"][i][field] = value
            self.pending = [candidate, original | {"id": "safe"}]
            self.assertEqual(self.selected(), self.pending[1:])
