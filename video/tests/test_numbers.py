"""The two-step number reader, from made-up chances and a tiny file made here."""

from __future__ import annotations

import io
import json
import os
import tempfile
import threading
import unittest
from contextlib import redirect_stderr
from hashlib import sha256
from pathlib import Path
from unittest.mock import Mock, patch

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from processor import weights
from tiny_onnx import FLOAT, INT64, graph, info, model, node, tensor, whole, wholes

from vision import impressions, numbers, panorama
from vision.detection import Box, Player
from vision.media import Image
from vision.shirt import Vote


def chance(number: int, p: float) -> NDArray[np.float32]:
    out = np.zeros(101, np.float32)
    out[number] = p
    out[100 if number != 100 else 0] = 1 - p
    return out


def net(*looks: NDArray[np.float32]) -> Mock:
    """Says the same of every cut, or each of `looks` in turn."""
    made = Mock()
    made.forward.side_effect = [np.tile(one, (8, 1)) for one in looks] * 100
    return made


def tiny(row: NDArray[np.float32], size: int = 101) -> bytes:
    """A file of the reader's form that says `row` of every cut."""
    mean = wholes("axes", [1, 2, 3]), whole("keepdims", 0)
    nodes = [
        node("ReduceMean", ["input"], ["mean"], *mean),
        node("Unsqueeze", ["mean", "one"], ["column"]),
        node("Mul", ["column", "zero"], ["none"]),
        node("Add", ["none", "row"], ["chance"]),
    ]
    constants = [
        tensor("one", INT64, [1], [1]),
        tensor("zero", FLOAT, [1, size], [0.0] * size),
        tensor("row", FLOAT, [1, size], row[:size].tolist()),
    ]
    body = graph(
        "tiny",
        nodes,
        [info("input", FLOAT, [8, 3, 112, 128])],
        [info("chance", FLOAT, [8, size])],
        constants,
    )
    return model(body, 8, 17, domain="")


PICTURE: Image = np.full((400, 600, 3), 200, np.uint8)
BOX: Box = (100, 100, 60, 120)


def player(box: Box = BOX, number: str | None = "12", shared: bool = False) -> Player:
    return Player(box, (0, 0, 0), None, number, 90.0, native_box=box, shared=shared)


class NumberTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.dict(os.environ, HONE_MODELS=""))
        numbers._open.cache_clear()
        self.addCleanup(numbers._open.cache_clear)
        weights.forget()
        self.addCleanup(weights.forget)

    def read(self, first: NDArray[np.float32], second: Mock) -> dict[Box, tuple[int, float]]:
        found = numbers.Numbers(net(first), second).look(PICTURE, [BOX], [BOX])
        assert found is not None
        return found

    def test_one_read_says_the_formula(self) -> None:
        found = self.read(chance(37, 0.9), net(chance(37, 0.9)))
        self.assertEqual(found[BOX][0], 37)
        self.assertAlmostEqual(found[BOX][1], 0.7846, 3)
        low = self.read(chance(7, 0.9), net(chance(7, 0.9)))
        self.assertAlmostEqual(low[BOX][1], 0.5589, 3)

    def test_nothing_to_read_asks_no_reader(self) -> None:
        second = net(chance(37, 0.9))
        self.assertEqual(self.read(chance(100, 0.6), second), {})
        second.forward.assert_not_called()
        self.assertEqual(self.read(chance(37, 0.9), net(chance(37, 0.19))), {})

    def test_hidden_skaters_are_not_read_and_nothing_is_read_twice(self) -> None:
        front = (110, 130, 60, 120)
        first = net(chance(37, 0.99))
        both = numbers.Numbers(first, net(chance(37, 0.99)))
        for _ in range(2):
            found = both.look(PICTURE, [BOX, front], [BOX, front])
            assert found is not None
            self.assertEqual(list(found), [front])
        self.assertEqual(first.forward.call_count, 1)
        both.look(PICTURE.copy(), [front], [front])
        self.assertEqual(first.forward.call_count, 2)

    def test_eights_keep_their_order(self) -> None:
        boxes = [(10 + 40 * i, 100, 30, 60) for i in range(11)]
        second = net(chance(21, 0.99), chance(84, 0.99))
        found = numbers.Numbers(net(chance(1, 0.99)), second).look(PICTURE, boxes, boxes)
        assert found is not None
        self.assertEqual([found[box][0] for box in boxes], [21] * 8 + [84] * 3)

    def test_the_reader_sees_the_head_and_shirt_as_they_are(self) -> None:
        picture = np.zeros((256, 256, 3), np.uint8)
        picture[..., 0] = np.arange(256)
        picture[..., 1] = np.arange(256)[:, None]
        picture[..., 2] = 30
        first = net(chance(100, 0.9))
        numbers.Numbers(first, Mock()).look(picture, [(60, 60, 60, 120)], [])
        (batch,) = first.setInput.call_args.args
        self.assertEqual((batch.shape, batch.dtype), ((8, 3, 112, 128), np.float32))
        for u, v in ((0, 0), (127, 0), (0, 111), (127, 111), (64, 56)):
            want = [90 + (u - 64) * 0.525, 67.92 + v * 0.51321, 30]
            np.testing.assert_allclose(batch[0, :, v, u], want, atol=1.0)
        self.assertFalse(batch[1:].any())

    def test_only_full_batches_are_read_until_somebody_must_know(self) -> None:
        boxes = [(10 + 40 * i, 100, 30, 60) for i in range(3)]
        second = net(chance(21, 0.99))
        both = numbers.Numbers(net(chance(1, 0.99)), second)
        told: list[object] = []
        both.ask(PICTURE, boxes, boxes, lambda box, said: told.append(box))
        both.ask(PICTURE.copy(), boxes, boxes, lambda box, said: told.append(box))
        second.forward.assert_not_called()
        both.ask(PICTURE.copy(), boxes[:2], boxes, lambda box, said: told.append(box))
        self.assertEqual((second.forward.call_count, told), (1, boxes + boxes + boxes[:2]))
        both.ask(PICTURE.copy(), boxes[:1], boxes, lambda box, said: told.append(box))
        both.flush()
        self.assertEqual((second.forward.call_count, len(told)), (2, 9))

    def test_the_smaller_box_counts_when_somebody_is_in_front(self) -> None:
        big, small = (100, 100, 60, 120), (110, 180, 20, 50)
        self.assertTrue(numbers.hidden(big, [small]))
        self.assertFalse(numbers.hidden(small, [big]))
        self.assertFalse(numbers.hidden(big, [(150, 180, 20, 50)]))

    def test_a_certain_network_is_not_a_certain_read(self) -> None:
        self.assertLess(self.read(chance(37, 1.0), net(chance(37, 1.0)))[BOX][1], 1)
        both = numbers.Numbers(net(chance(37, 1.0)), net(chance(37, 1.0)))
        numbers.Pace().look(both, PICTURE, 0.0, [BOX], [BOX], False, lambda *_: None)
        both.flush()

    def test_review_shows_only_a_sure_read_of_a_clear_skater(self) -> None:
        def attach(p: Player, others: list[Box], first: float = 0.999) -> str | None:
            both = numbers.Numbers(net(chance(37, 0.999)), net(chance(37, first)))
            with patch.object(numbers, "reader", return_value=both):
                impressions.attach(PICTURE, [p], {}, [BOX, *others])
            return p.number

        sure = player()
        self.assertEqual(attach(sure, []), "37")
        self.assertIsNotNone(sure.stamp)
        self.assertIsNone(attach(player(), [], 0.97))
        self.assertEqual(attach(player(), [], 0.98), "37")
        self.assertIsNone(attach(player(), [(105, 130, 60, 120)]))
        self.assertIsNone(attach(player(shared=True), []))
        # Behind it, or touching by less than half, the read stands.
        self.assertEqual(attach(player(), [(100, 80, 60, 120), (140, 130, 60, 120)]), "37")

    def test_a_vote_that_disagrees_gives_neither_ink_nor_stamp(self) -> None:
        def attach(number: int) -> Player:
            p = player()
            vote = Vote((number, True), 1.2, True, 0.99, 0.5, 0.3, 5)
            both = numbers.Numbers(net(chance(37, 0.999)), net(chance(37, 0.999)))
            with patch.object(numbers, "reader", return_value=both):
                impressions.attach(PICTURE, [p], {BOX: vote}, [BOX])
            return p

        agrees, differs = attach(37), attach(12)
        self.assertEqual((agrees.stamp, agrees.ink), (5, True))
        self.assertEqual((differs.stamp, differs.ink), (impressions._stamp(PICTURE, BOX), None))

    def test_a_look_that_is_not_due_reads_nothing(self) -> None:
        first = net(chance(37, 0.999))
        p = player()
        with patch.object(numbers, "reader", return_value=numbers.Numbers(first, Mock())):
            impressions.attach(PICTURE, [p], {}, [BOX], due=False)
        self.assertIsNone(p.number)
        first.forward.assert_not_called()

    def test_a_skater_cut_off_by_the_lower_edge_still_hides(self) -> None:
        low = (100, 300, 60, 100)
        detector = Mock(net=None)
        detector.boxes.return_value = [low]
        found = panorama.Proposals()
        self.assertEqual(panorama.players(detector, PICTURE, PICTURE, None, proposals=found), [])
        self.assertEqual(found.clipped, [low])

    def test_without_the_files_the_review_is_as_before(self) -> None:
        p = player()
        impressions.attach(PICTURE, [p], {}, [BOX])
        self.assertEqual(p.number, "12")
        self.assertIsNone(numbers.reader())

    def test_a_run_that_fails_falls_back_for_good(self) -> None:
        second = Mock()
        second.forward.side_effect = cv.error("broken")
        first = net(chance(37, 0.99))
        both = numbers.Numbers(first, second, [("numbers", "a" * 64)])
        p = player()
        with (
            patch.object(numbers, "reader", return_value=both),
            redirect_stderr(io.StringIO()) as said,
        ):
            impressions.attach(PICTURE, [p], {}, [BOX])
            impressions.attach(PICTURE.copy(), [p], {}, [BOX])
        self.assertEqual(said.getvalue(), "numbers_failed\n")
        self.assertEqual((p.number, both.failed, first.forward.call_count), ("12", True, 1))
        both.named()
        self.assertEqual(weights.ran(), {})

    def test_a_first_look_that_fails_says_nothing_of_the_second_network(self) -> None:
        first = Mock()
        first.forward.side_effect = cv.error("broken")
        both = numbers.Numbers(first, net(chance(37, 0.99)))
        weights.forget()
        with redirect_stderr(io.StringIO()):
            both.look(PICTURE, [BOX], [BOX])
        self.assertTrue(both.failed)
        self.assertNotEqual(weights.nets(False).get("numbers"), "failed")

    def test_past_the_time_what_waits_is_read_and_reading_stops(self) -> None:
        first, second = net(chance(37, 0.99)), net(chance(37, 0.99))
        both = numbers.Numbers(first, second, [("numbers", "a" * 64)])
        told: list[object] = []
        both.ask(PICTURE, [BOX], [BOX], lambda box, said: told.append(box))
        self.addCleanup(numbers.finish_by, numbers.math.inf)
        numbers.finish_by(0)
        both.searched(0, 60)
        both.ask(PICTURE.copy(), [BOX], [BOX], lambda box, said: told.append(box))
        p = player()
        with patch.object(numbers, "reader", return_value=both):
            impressions.attach(PICTURE.copy(), [p], {}, [BOX])
        self.assertEqual((told, second.forward.call_count, p.number), ([BOX], 1, None))
        self.assertEqual((both.stopped, both.failed, first.forward.call_count), (True, False, 1))
        both.named()
        self.assertEqual(weights.ran(), {"numbers": "a" * 64, "numbers-stopped": "a" * 64})

    def test_a_call_that_hangs_is_left_behind(self) -> None:
        gate = threading.Event()
        self.addCleanup(gate.set)
        second = Mock()
        second.forward.side_effect = lambda: gate.wait(5)
        reader = numbers.Numbers(net(chance(37, 0.99)), second)
        with patch.object(numbers, "CALL", 0.2):
            self.assertIsNone(reader.look(PICTURE, [BOX], [BOX]))
        self.assertTrue(reader.failed)
        # Nothing was read, so today's reader read the whole film.
        self.assertIsNone(reader.read_upto())

    def test_a_call_that_hangs_at_opening_is_no_reader(self) -> None:
        gate = threading.Event()
        self.addCleanup(gate.set)
        good = tiny(chance(37, 0.999))
        hang = patch.object(numbers, "_chances", lambda *_: gate.wait(5))
        with patch.object(numbers, "CALL", 0.2), hang:
            self.assertIsNone(self.files(numbers_first=good, numbers=good))

    def test_after_a_failure_the_record_says_the_oldest_second_left_unread(self) -> None:
        second = Mock()
        answer = np.tile(chance(37, 0.99), (8, 1))
        second.forward.side_effect = [answer, ValueError()]
        reader = numbers.Numbers(net(chance(37, 0.99)), second)
        boxes: list[Box] = [(i * 80, 100, 40, 80) for i in range(7)]
        # Seven wait at 0; at 5 eight are read and six of the second look stay.
        for at, some in ((0.0, boxes), (5.0, boxes), (10.0, boxes[:2])):
            reader.at = at
            reader.ask(PICTURE.copy(), some, some, lambda *_: None)
        self.assertEqual((reader.failed, reader.read_upto()), (True, 5.0))

    def reads(
        self, film: float, look: float, crops: float, steady: bool = True
    ) -> numbers.Numbers:
        """A film's search on a given clock, five looks a second."""
        clock = [0.0]

        def forward() -> NDArray[np.float32]:
            clock[0] += crops
            return np.tile(chance(37, 0.99), (8, 1))

        second = Mock()
        second.forward.side_effect = forward
        first = Mock()
        first.forward.return_value = np.tile(chance(37, 0.99), (8, 1))
        reader = numbers.Numbers(first, second)
        with patch.object(numbers, "time", Mock(monotonic=lambda: clock[0])):
            for i in range(int(film * 5)):
                clock[0] += look
                reader.at = i / 5
                reader.look(PICTURE.copy(), [BOX], [BOX])
                reader.searched(i / 5, film, steady=steady)
        self.took = clock[0]
        return reader

    def test_reading_never_costs_the_search_its_end(self) -> None:
        self.addCleanup(numbers.finish_by, numbers.math.inf)
        numbers.finish_by(1000)
        quick = self.reads(film=600, look=0.2, crops=0.1)
        self.assertEqual((quick.stopped, quick.read_upto()), (False, None))
        # The search alone takes 900 of 1000 seconds: numbers are read for what is left.
        with patch.object(numbers, "FINDERS", 1):
            slow = self.reads(film=600, look=0.3, crops=0.1)
        self.assertTrue(slow.stopped)
        self.assertAlmostEqual(slow.read_upto() or 0, 200, delta=2)
        self.assertLess(self.took, 1001)
        # With more finders a second of reading holds the search up by less.
        with patch.object(numbers, "FINDERS", 4):
            self.assertAlmostEqual(self.reads(600, 0.3, 0.1).read_upto() or 0, 10.2)
        # Beside the recording only the end itself counts.
        numbers.finish_by(120)
        self.assertAlmostEqual(self.reads(600, 0.2, 0.1, steady=False).read_upto() or 0, 80.2)
        numbers.finish_by(1000)
        # The search alone is too long already.
        self.assertAlmostEqual(self.reads(600, 0.5, 0.1).read_upto() or 0, 10.2)

    def test_waiting_for_film_takes_no_time_from_reading(self) -> None:
        self.addCleanup(numbers.finish_by, numbers.math.inf)
        numbers.finish_by(1000)
        reader = numbers.Numbers(net(chance(37, 0.99)), net(chance(37, 0.99)))
        clock = Mock(return_value=0)
        with patch.object(numbers, "time", Mock(monotonic=clock)):
            reader.searched(0, 600)
            clock.return_value = 340  # 240 of it waiting.
            reader.waited(240)
            reader.searched(100, 600)
            self.assertFalse(reader.stopped)

    def test_a_rested_skater_is_still_read_for_the_review(self) -> None:
        both = numbers.Numbers(net(chance(37, 0.999)), net(chance(37, 0.999)))
        pace = numbers.Pace()
        for at, picture in ((0.0, PICTURE.copy()), (0.2, PICTURE)):
            pace.look(both, picture, at, [BOX], [BOX], False, lambda *_: None)
            both.flush()
        self.assertEqual(list(both.look(PICTURE, [BOX], [BOX]) or {}), [BOX])

    def test_of_reads_within_three_tenths_only_the_surest_counts(self) -> None:
        seen = numbers._Seen()
        for at, odds in ((0.0, 1.0), (0.2, 2.0), (0.4, 1.5), (0.5, 1.0)):
            seen.add(at, 37, odds)
        self.assertEqual(seen.sums, {37: 3.0})

    def test_without_the_files_a_cut_off_box_changes_nothing(self) -> None:
        p = player()
        impressions.attach(PICTURE, [p], {}, [BOX], True, [(100, 130, 60, 100), BOX])
        self.assertEqual(p.number, "12")

    def paced(self, looks: list[list[Box]], p: float = 0.999, cut: int = -1) -> list[list[Box]]:
        """The boxes read in each of these looks, 0.2 s apart."""
        both = numbers.Numbers(net(chance(37, p)), net(chance(37, p)))
        pace = numbers.Pace()
        read: list[list[Box]] = []
        for i, boxes in enumerate(looks):
            now: list[Box] = []
            pace.look(
                both, PICTURE.copy(), i / 5, boxes, boxes, i == cut, lambda b, _, n=now: n.append(b)
            )
            both.flush()
            read.append(now)
        return read

    def test_a_sure_skater_is_looked_at_again_only_every_two_seconds(self) -> None:
        walk = [[(100 + 2 * i, 100, 60, 120)] for i in range(25)]
        self.assertEqual([i for i, read in enumerate(self.paced(walk)) if read], [0, 10, 20])
        # Unsure reads never rest, and a cut starts over.
        self.assertTrue(all(self.paced(walk, p=0.6)))
        self.assertTrue(self.paced(walk, cut=3)[3])

    def test_whoever_meets_somebody_is_read_again_at_once(self) -> None:
        near = (115, 95, 60, 120)
        for other in (near, (100, 130, 60, 120)):
            read = self.paced([[BOX], [BOX], [BOX, other], [BOX]])
            self.assertEqual([BOX in r for r in read], [True, False, other == near, True])
        self.assertIn(BOX, self.paced([[BOX], [BOX], [], [BOX]])[3])

    def files(self, **models: bytes | None) -> numbers.Numbers | None:
        """The reader of a store that holds these files."""
        numbers._open.cache_clear()
        store = Path(self.enterContext(tempfile.TemporaryDirectory())) / "weights"
        store.mkdir()
        for name, data in models.items():
            if data is None:
                continue
            part = name.replace("_", "-")
            (store / f"{part}.onnx").write_bytes(data)
            note = {"file": f"{part}.onnx", "bytes": len(data), "sha256": sha256(data).hexdigest()}
            (store / f"{part}.json").write_text(json.dumps(note))
        with patch.dict(os.environ, HONE_MODELS=str(store)):
            return numbers.reader()

    def test_files_that_read_to_the_end_are_named(self) -> None:
        good = tiny(chance(37, 0.999))
        both = self.files(numbers_first=good, numbers=good)
        assert both is not None
        both.named()
        self.assertEqual(weights.ran(), {})
        found = both.look(PICTURE, [BOX], [BOX])
        assert found is not None
        self.assertEqual(found[BOX][0], 37)
        both.named()
        sha = sha256(good).hexdigest()
        self.assertEqual(weights.ran(), {"numbers-first": sha, "numbers": sha})

    def test_chances_that_are_not_numbers_are_refused(self) -> None:
        for value in (np.nan, np.inf, -0.5, 2.0):
            bad = np.full(101, value, np.float32)
            both = numbers.Numbers(net(chance(37, 0.99)), net(bad))
            self.assertIsNone(both.look(PICTURE, [BOX], [BOX]))

    def test_a_missing_or_wrong_file_is_no_reader(self) -> None:
        good = tiny(chance(37, 0.999))
        self.enterContext(patch.object(numbers.chip, "HERE", False))
        for wrong, word in (
            (None, ""),
            (b"not a model", ""),
            (tiny(chance(37, np.nan)), "numbers_not_opened\n"),
        ):
            with redirect_stderr(io.StringIO()) as said:
                self.assertIsNone(self.files(numbers_first=good, numbers=wrong))
            self.assertEqual(said.getvalue(), word)


if __name__ == "__main__":
    unittest.main()
