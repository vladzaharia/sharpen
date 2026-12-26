"""What made a review, and what it was unsure about. Numbers and fixed words, never a name."""

from __future__ import annotations

import json
import os
import shutil
from collections.abc import Iterable, Iterator
from hashlib import file_digest, sha256
from pathlib import Path
from typing import Any

import reviewer
import vision
from reviewer.contract import REGISTRY, SIDES, Record, integer, topics
from reviewer.control import NEUTRAL
from reviewer.highlights import KINDS
from reviewer.providers import SOL, TERRA
from vision import numbers

from .contract import NAME
from .director import Observation

FILES = 32
BYTES = 512 * 1024
_PHASES = ("live", "drill", "warmup", "stopped", "missing", "uncertain")
# In order of worth: the first parts keep their place when the files run out.
COLUMNS = {
    "select": "clip input angle start end at score quality route offered outcome published",
    "review": "clip reader phase quality relevance event eventConfidence eventFrames",
    "reads": "clip reader side metric before decision after observed confidence sideConfidence"
    " number sweater numberConfidence kit unit digits",
    "control": "clip reader view at state same carrier number sweater visible",
    "clip-tracks": "clip track first last seen side number color",
    "tracks": "input track first last seen quality number color",
    # The last file, when the limit left something out.
    "cut": "part kept files",
}


def _hash(path: Path) -> str:
    with path.open("rb") as file:
        return file_digest(file, "sha256").hexdigest()


def _code(*files: Path) -> str:
    whole = sha256()
    for path in files:
        whole.update(f"{path.parent.name}/{path.name}\0{_hash(path)}\n".encode())
    return whole.hexdigest()


def versions(watched: bool) -> Record:
    """Hash the files this process loaded. A cached upgrade watches no film."""
    see = Path(vision.__file__).parent
    read = Path(reviewer.__file__).parent
    models: Record = {}
    if watched:
        if finder := os.environ.get("HONE_YOLOX_PATH"):
            models["finder"] = _hash(Path(finder))
        models["numbers"] = _hash(see / "digits.onnx")
    return {
        **models,
        "prompts": _code(read / "packet.py", read / "routing.py"),
        "topics": _hash(REGISTRY),
        "rules": _code(
            *(
                p
                for folder in (see, see / "record", read, Path(__file__).parent)
                for p in sorted(folder.glob("*.py"))
            )
        ),
        "reader": SOL,
        "checker": TERRA,
    }


# A model's answer is untrusted. Only small whole numbers and known words are kept.
def _whole(value: object) -> int | None:
    return value if integer(value, 1000) else None


def _word(value: object, known: Iterable[str]) -> str | None:
    return value if isinstance(value, str) and value in known else None


def _wholes(value: object) -> list[int] | None:
    if not isinstance(value, list) or len(value) > 32:
        return None
    return [v for v in value if integer(v, 1000)]


def _rows(answer: Record, field: str) -> list[Record]:
    rows = answer.get(field)
    return (
        [r for r in rows[:8] if isinstance(r, dict)] if isinstance(rows, list) else []
    )


def _control(
    clip: str, reader: int, times: list[float], raw: object
) -> Iterator[list[object]]:
    if not isinstance(raw, dict):
        return

    def column(name: str) -> list[object]:
        values = raw.get(name)
        return (
            values
            if isinstance(values, list) and len(values) == len(times)
            else [None] * len(times)
        )

    for i, at in enumerate(times):
        same = column("same")[i]
        yield [
            clip,
            reader,
            i + 1,
            round(at, 3),
            _word(column("state")[i], ("session", *SIDES, *NEUTRAL)),
            same if type(same) is bool else None,
            _whole(column("carrier")[i]),
            _whole(column("number")[i]),
            _whole(column("sweater")[i]),
            _wholes(column("visible")[i]),
        ]


def _answers(answers: list[Record], tables: dict[str, list[list[object]]]) -> None:
    known = topics()
    for row in answers:
        clip = row["clip"]
        for reader, answer in enumerate((row["first"], row["second"]), 1):
            if not isinstance(answer, dict):
                continue
            event = answer.get("event")
            event = event if isinstance(event, dict) else {}
            tables["review"].append(
                [
                    clip,
                    reader,
                    _word(answer.get("phase"), _PHASES),
                    _whole(answer.get("quality")),
                    _whole(answer.get("relevance")),
                    _word(event.get("kind"), ("none", *KINDS)),
                    _whole(event.get("confidence")),
                    _wholes(event.get("frames")),
                ]
            )
            for read in _rows(answer, "reads"):
                tables["reads"].append(
                    [
                        clip,
                        reader,
                        _word(read.get("side"), ("session", *SIDES)),
                        _word(read.get("metric"), known),
                        *(_whole(read.get(k)) for k in ("before", "decision", "after")),
                        _word(read.get("observed"), ("yes", "no", "unknown")),
                        *(
                            _whole(read.get(k))
                            for k in (
                                "confidence",
                                "sideConfidence",
                                "number",
                                "sweater",
                                "numberConfidence",
                            )
                        ),
                        *(_wholes(read.get(k)) for k in ("kit", "unit", "digits")),
                    ]
                )
            tables["control"] += _control(
                clip, reader, row["times"], answer.get("control")
            )


def _clip_tracks(clip: Record) -> Iterator[list[object]]:
    # What the store's readers read leaves a job only as the record's number rows.
    reader = numbers.reader()
    hidden = reader is not None and reader.ran
    for track in clip["tracks"]:
        times = [seen["at"] for seen in track["observations"]]
        number = None if hidden else track.get("number")
        if times:
            yield [
                clip["id"],
                track.get("id"),
                round(min(times), 3),
                round(max(times), 3),
                len(times),
                _word(track.get("side"), ("session", *SIDES)),
                int(number) if number is not None else None,
                _whole(track.get("sweater")),
            ]


def _tracks(observations: list[Observation]) -> list[list[object]]:
    """One row for each path the replay map follows, over all its sightings."""
    paths: dict[tuple[int, int], list[Any]] = {}
    for index, at, rows, _ in observations:
        for row in rows:
            # Without the replay map a row is [id, x, y, w, h], nothing read.
            serial = row[0]
            number, quality, color = row[7:10] if len(row) >= 10 else (-1, 0, 0)
            path = paths.setdefault(
                (index, serial), [index, serial, round(at, 3), 0, 0, 0, None, 0]
            )
            path[3] = round(at, 3)
            path[4] += 1
            path[5] = max(path[5], quality)
            path[6] = number if number >= 0 else path[6]
            path[7] = color or path[7]
    return list(paths.values())


def _files(part: str, rows: list[list[object]]) -> Iterator[bytes]:
    head = json.dumps(
        {"format": 1, "part": part, "columns": COLUMNS[part].split()},
        separators=(",", ":"),
    ).encode()[:-1]
    head += b',"rows":['
    lines: list[bytes] = []
    size = len(head) + 2
    for row in rows:
        line = json.dumps(row, allow_nan=False, separators=(",", ":")).encode()
        if lines and size + len(line) + 1 > BYTES:
            yield head + b",".join(lines) + b"]}"
            lines, size = [], len(head) + 2
        lines.append(line)
        size += len(line) + 1
    if lines:
        yield head + b",".join(lines) + b"]}"


def _write(
    folder: Path,
    result: Record,
    offered: list[Record],
    candidates: list[Record],
    clips: list[Record],
    observations: list[Observation],
) -> list[Record]:
    tables: dict[str, list[list[object]]] = {part: [] for part in COLUMNS}
    answers = result.get("answers", [])
    outcomes = {row["clip"]: row["outcome"] for row in answers}
    sent = {clip["id"] for clip in offered}
    published = {clip["id"] for clip in clips}
    for clip in candidates:
        key = clip["id"]
        tables["select"].append(
            [
                key,
                clip.get("inputIndex"),
                clip["angle"],
                *(round(clip[k], 3) for k in ("start", "end", "at")),
                clip.get("score"),
                clip.get("quality"),
                _word(clip.get("route"), ("ranked", "audit")),
                key in sent,
                outcomes.get(key, "not-reviewed"),
                key in published,
            ]
        )
        tables["clip-tracks"] += _clip_tracks(clip)
    _answers(answers, tables)
    tables["tracks"] = _tracks(observations)
    folder.mkdir()
    files: list[Record] = []

    def write(name: str, data: bytes) -> None:
        (folder / name).write_bytes(data)
        files.append(
            {"name": name, "bytes": len(data), "sha256": sha256(data).hexdigest()}
        )

    made: dict[str, int] = {}
    for part, rows in tables.items():
        for i, data in enumerate(_files(part, rows)):
            made[part] = i + 1
            if len(files) < FILES:
                write(f"{part}-{i}", data)
    if sum(made.values()) > FILES:
        (folder / files.pop()["name"]).unlink()
        kept = [file["name"].rpartition("-")[0] for file in files]
        lost: list[list[object]] = [
            [part, kept.count(part), count]
            for part, count in made.items()
            if kept.count(part) < count
        ]
        write("cut-0", next(_files("cut", lost)))
    return files


def record(
    out: Path,
    job: Record,
    result: Record,
    offered: list[Record],
    candidates: list[Record],
    clips: list[Record],
    observations: list[Observation],
) -> Record:
    """Status fields for a finished review. Nothing here may fail a paid one.
    An empty list had nothing to keep. A fault leaves the list out."""
    kept: Record = {}
    try:
        kept["versions"] = versions(not job["upgrade"])
        kept["evidence"] = _write(
            out / "evidence", result, offered, candidates, clips, observations
        )
    except Exception:  # noqa: BLE001 - the review is already paid for
        shutil.rmtree(out / "evidence", ignore_errors=True)
    return kept


def listed(status: Record, name: str) -> bool:
    return bool(NAME.fullmatch(name)) and any(
        file["name"] == name for file in status.get("evidence", [])
    )
