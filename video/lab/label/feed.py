"""Film in, and questions out for a model.

A batch is one JSON file beside its pictures, under batches/GAME in the store's folder:

    {"pictures": {"a": "frames/a.jpg"},
     "items": [{"moment": "first", "task": "number", "lines": ["division-10"], "ask": {"pictures": ["a"]}}]}

The names of pictures and moments are only for the file. Here they become random ids.
"""

from __future__ import annotations

import json
import secrets
from collections.abc import Callable
from pathlib import Path

import cv2
import numpy as np

from . import tasks
from .store import PICTURE_BYTES, Store
from .tasks import Record, Refused

_BATCH_BYTES = 16 * 1024 * 1024


# Whether film of this game may still be used. None when nobody could say.
May = Callable[[str], bool | None]


def no_answer(game: str) -> None:
    """Until the film store is asked, no game may be used."""


def _read(path: Path, most: int) -> bytes:
    if not path.is_file() or path.stat().st_size > most:
        raise Refused(f"{path.name} is missing or too large")
    return path.read_bytes()


def _size(jpeg: bytes, name: str) -> tuple[int, int]:
    try:
        image = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
    except cv2.error:
        image = None
    if image is None:
        raise Refused(f"{name} is not a picture")
    return image.shape[1], image.shape[0]


def _names(value: object) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(one, str) for one in value):
        raise Refused("names")
    return value


def load(store: Store, game: str, batch: Path, may: May = no_answer) -> int:
    """Adds one film of this game with all its questions, or nothing at all."""
    if not batch.resolve().is_relative_to(store.batches(game)):
        raise Refused(f"the batch must be in {store.batches(game)}")
    if may(game) is not True:
        raise Refused("the film store does not say that this game may be used")
    top = batch.resolve().parent
    try:
        given = tasks.exact(json.loads(_read(batch, _BATCH_BYTES)), {"pictures", "items"})
    except (ValueError, RecursionError) as error:
        raise Refused(f"{batch.name}: {error}") from error
    if not isinstance(given["pictures"], dict) or not isinstance(given["items"], list):
        raise Refused("pictures and items")
    if not given["items"]:
        raise Refused("no items")
    pictures: dict[str, str] = {}
    try:
        with store.together():
            film = store.add_film(game)
            for name, place in given["pictures"].items():
                path = (top / place).resolve() if isinstance(place, str) else top
                if not path.is_relative_to(top):
                    raise Refused(f"{name} is outside the batch's folder")
                jpeg = _read(path, PICTURE_BYTES)
                pictures[name] = store.add_picture(film, jpeg, _size(jpeg, name))
            moments: dict[str, str] = {}
            for n, one in enumerate(given["items"], 1):
                try:
                    got = tasks.exact(one, {"moment", "task", "lines", "ask"})
                    ask = got["ask"]
                    if not isinstance(ask, dict) or not isinstance(got["moment"], str):
                        raise Refused("moment and ask")
                    names = _names(ask.get("pictures"))
                    if not set(names) <= set(pictures):
                        raise Refused("unknown picture")
                    store.add_item(
                        film,
                        moments.setdefault(got["moment"], secrets.token_hex(16)),
                        got["task"],
                        {**ask, "pictures": [pictures[name] for name in names]},
                        lines=_names(got["lines"]),
                    )
                except Refused as error:
                    raise Refused(f"item {n}: {error}") from error
            store.write_files()
    except BaseException:
        store.drop_files(list(pictures.values()))
        store.write_files()
        raise
    return len(given["items"])


def questions(store: Store, set_id: str) -> Record:
    """What a model is given: ids, tasks, asks and where the pictures are. Never the truth."""
    items = store.read_set(set_id)["items"]
    return {
        "items": [{key: item[key] for key in ("id", "task", "ask")} for item in items],
        "pictures": {
            picture: str(store.picture_path(picture))
            for picture in sorted({p for item in items for p in item["pictures"]})
        },
    }
