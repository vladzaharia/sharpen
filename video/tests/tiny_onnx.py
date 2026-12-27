"""Tiny ONNX files written by hand: the film image has no `onnx` package.

A file is one protobuf message. Field numbers are those of onnx.proto.
"""

from __future__ import annotations

import struct

FLOAT, INT64 = 1, 7
_INT, _GRAPH, _INTS = 2, 5, 7


def number(value: int) -> bytes:
    out = bytearray()
    while value > 0x7F:
        out.append(value & 0x7F | 0x80)
        value >>= 7
    return bytes([*out, value])


def field(key: int, value: int | bytes | str) -> bytes:
    if isinstance(value, int):
        return number(key << 3) + number(value)
    data = value.encode() if isinstance(value, str) else value
    return number(key << 3 | 2) + number(len(data)) + data


def opset(domain: str, version: int) -> bytes:
    """One `opset_import` of a model. Appended to a file, it is one more."""
    return field(8, field(1, domain) + field(2, version))


def function(name: str, domain: str) -> bytes:
    """One function of the file's own. Appended to a file, it is one more."""
    return field(25, field(1, name) + field(10, domain))


def tensor(name: str, kind: int, dims: list[int], values: list[float]) -> bytes:
    if kind == FLOAT:
        data = field(4, struct.pack(f"<{len(values)}f", *values))
    else:
        data = field(7, b"".join(number(int(v) & 2**64 - 1) for v in values))
    return b"".join(field(1, d) for d in dims) + field(2, kind) + data + field(8, name)


def raw_floats(name: str, values: list[float]) -> bytes:
    raw = struct.pack(f"<{len(values)}f", *values)
    return field(1, len(values)) + field(2, FLOAT) + field(8, name) + field(9, raw)


def external_floats(name: str, size: int, location: str) -> bytes:
    """A tensor whose values are kept in a file beside the model."""
    where = field(13, field(1, "location") + field(2, location))
    return field(1, size) + field(2, FLOAT) + field(8, name) + where + field(14, 1)


def whole(name: str, value: int) -> bytes:
    return field(1, name) + field(3, value) + field(20, _INT)


def wholes(name: str, values: list[int]) -> bytes:
    return field(1, name) + b"".join(field(8, v) for v in values) + field(20, _INTS)


def subgraph(name: str, value: bytes) -> bytes:
    return field(1, name) + field(6, value) + field(20, _GRAPH)


def node(
    op: str, inputs: list[str], outputs: list[str], *attributes: bytes, domain: str | None = None
) -> bytes:
    return (
        b"".join(field(1, i) for i in inputs)
        + b"".join(field(2, o) for o in outputs)
        + field(4, op)
        + b"".join(field(5, a) for a in attributes)
        + (b"" if domain is None else field(7, domain))
    )


def info(name: str, kind: int, shape: list[int | str]) -> bytes:
    """An input or output of a graph: its name, element type and shape. A name in the
    shape stands for any size."""
    dims = b"".join(field(1, field(1 if isinstance(d, int) else 2, d)) for d in shape)
    return field(1, name) + field(2, field(1, field(1, kind) + field(2, dims)))


def graph(
    name: str,
    nodes: list[bytes],
    inputs: list[bytes],
    outputs: list[bytes],
    constants: list[bytes] | None = None,
) -> bytes:
    return (
        b"".join(field(1, n) for n in nodes)
        + field(2, name)
        + b"".join(field(5, c) for c in constants or [])
        + b"".join(field(11, i) for i in inputs)
        + b"".join(field(12, o) for o in outputs)
    )


def model(body: bytes, ir: int, version: int, domain: str | None = None) -> bytes:
    """With no `domain`, the default set is listed by its version alone."""
    named = b"" if domain is None else field(1, domain)
    return field(1, ir) + field(7, body) + field(8, named + field(2, version))
