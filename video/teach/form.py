"""form.py <order.json>: the number reader in Core ML's own form, for Apple's chip: the last turn of a passed round (`do: "form"`).

One order in, one result out (<out>/result.json) and, when it holds, `<out>/made/<sha>.coreml`: the compiled folder
as one zip, compiled by Core ML itself, so no Xcode is needed. The network is `base.onnx` of the order. The bytes
differ at each making, so what was made once is kept in <work> and never made again for this order's folders.

The bar is asked as the film program opens this form: `vision/chip.py` gives `numbers` CPUAndGPU and never asks
for processors alone (where the form fails it reads the ONNX file itself). Where Metal gives no device no form
is opened at all, so the comparison is always on the chip.
The rules: learn-alone.md, section 6."""
import sys; sys.dont_write_bytecode = True
import ctypes, hashlib, io, json, os, shutil, types, zipfile
from ctypes import c_void_p
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(1, str(HERE.parent))
os.environ['TQDM_DISABLE'] = '1'  # The converter's bars.

import numpy as np
from processor.weights import check_onnx
from vision import chip

SHAPE = (8, 3, 112, 128)
WIDTH = 101
OPSET = 17
MOST = 30_000_000  # Bytes of the network, and of its form.
BATCHES = 8
FAR = 0.03  # The most that any chance may differ.
SURE = 0.5  # Where the ONNX file is at least this sure, the form must answer the same.
NOTHING = WIDTH - 1  # The answer "nothing to read"; the others are numbers.
DIGITS = 4  # At least this many sure answers are numbers, or the cuts have told nothing.
# Seconds to open the form and for one answer. Behind the walls Apple's cache is closed and the chip
# takes long to open; no film waits for this turn.
OPEN, ANSWER = 180.0, 60.0


class Unfit(Exception):
    """No form: its words are fixed ones of this file."""


def shaped(model) -> None:
    '''Exactly the opset, input and answer of the reader that is online.'''
    if [s.version for s in model.opset_import if s.domain in ('', 'ai.onnx')] != [OPSET]:
        raise Unfit('opset')
    held = {t.name for t in model.graph.initializer}
    for found, name, shape in (
        ([v for v in model.graph.input if v.name not in held], 'input', SHAPE),
        (list(model.graph.output), 'chance', (SHAPE[0], WIDTH)),
    ):
        if len(found) != 1 or found[0].name != name:
            raise Unfit('names')
        kind = found[0].type.tensor_type
        if kind.elem_type != 1 or tuple(d.dim_value for d in kind.shape.dim) != shape:
            raise Unfit('shape')


def plain(m):
    """ as inputs, no open bounds, no slice backwards, no <=: what the converter knows."""
    import onnx

    make, keep, out = onnx.helper.make_node, [], []
    for node in m.graph.node:
        if node.op_type == 'Constant' and node.attribute[0].name == 'value':
            tensor = onnx.TensorProto()
            tensor.CopyFrom(node.attribute[0].t)
            tensor.name = node.output[0]
            m.graph.initializer.append(tensor)
        else:
            keep.append(node)
    held = {t.name: onnx.numpy_helper.to_array(t) for t in m.graph.initializer}
    lowest = np.array(-3e38, np.float32)
    m.graph.initializer.append(onnx.numpy_helper.from_array(lowest, 'lowest'))
    for node in keep:
        if node.op_type == 'Clip' and len(node.input) > 1 and node.input[1] == '':
            node.input[1] = 'lowest'
        backwards = (
            node.op_type == 'Slice'
            and len(node.input) > 4
            and node.input[4] in held
            and held[node.input[4]].tolist() == [-1]
        )
        if backwards:
            name = node.output[0] + '_flip'
            order = np.arange(3)[::-1].copy().astype(np.int64)
            m.graph.initializer.append(onnx.numpy_helper.from_array(order, name))
            axis = int(held[node.input[3]][0])
            node = make('Gather', [node.input[0], name], list(node.output), axis=axis)
        if node.op_type == 'LessOrEqual':
            out.append(make('Greater', list(node.input), [node.output[0] + '_gt']))
            node = make('Not', [node.output[0] + '_gt'], list(node.output))
        out.append(node)
    have = {t.name for t in m.graph.initializer} | {i.name for i in m.graph.input} | {''}
    left, ordered = out, []
    while left:
        now = [n for n in left if all(i in have for i in n.input)]
        if not now:
            raise Unfit('graph')
        ordered += now
        have |= {o for n in now for o in n.output}
        ids = {id(n) for n in now}
        left = [n for n in left if id(n) not in ids]
    for i, node in enumerate(ordered):
        node.name = f'n{i}'
    del m.graph.node[:]
    m.graph.node.extend(ordered)
    return m


def tracer():
    """PyTorch 2.16 took the public `torch.jit.trace` away. The inner one is a private name: at an update it is tried again."""
    import torch
    found = getattr(getattr(torch.jit, '_trace', None), 'trace', None)
    if not callable(found): raise Unfit(f'PyTorch {torch.__version__} has no torch.jit._trace.trace')
    return torch, found


def compiled(package: str) -> Path:
    """+[MLModel compileModelAtURL:error:], spoken to as chip.py speaks to Core ML. The folder it laid down."""
    lib = chip._objc(); pool = lib.objc_autoreleasePoolPush()
    try:
        url = chip._made('NSURL', 'fileURLWithPath:', chip._text(package))
        got = chip._made('MLModel', 'compileModelAtURL:error:', c_void_p(url), c_void_p())
        return Path(os.fsdecode(chip._tell(chip._made(got, 'path'), 'UTF8String', gives=ctypes.c_char_p)))
    finally: lib.objc_autoreleasePoolPop(pool)


def packed(folder: Path) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_STORED) as archive:
        for file in sorted(p for p in folder.rglob('*') if p.is_file()):
            info = zipfile.ZipInfo(str(file.relative_to(folder)), (1980, 1, 1, 0, 0, 0))
            info.external_attr = 0o600 << 16
            archive.writestr(info, file.read_bytes())
    return out.getvalue()


def onnx_to_torch():
    """onnx2torch, without torchvision: its libraries lead outside the machine's folder. onnx2torch imports
    it for layers that find boxes, which the reader has none of, so it finds these names and no more."""

    def absent(*_args, **_more):
        raise Unfit('a layer needs torchvision')

    ops = types.ModuleType('torchvision.ops')
    ops.roi_align = ops.box_convert = ops.nms = absent
    stand_in = types.ModuleType('torchvision')
    stand_in.ops = ops
    sys.modules.update({'torchvision': stand_in, 'torchvision.ops': ops})
    try:
        import onnx2torch
    finally:
        del sys.modules['torchvision'], sys.modules['torchvision.ops']
    return onnx2torch


def convert(path: Path) -> bytes:
    """The compiled folder as one zip."""
    torch, trace = tracer()
    import coremltools as ct
    import onnxslim

    torch.greater = torch.gt
    slim = onnxslim.slim(str(path), input_shapes=['input:8,3,112,128'])
    net = onnx_to_torch().convert(plain(slim)).eval()
    made = ct.convert(
        trace(net, torch.zeros(SHAPE), check_trace=False),
        inputs=[ct.TensorType(name='input', shape=SHAPE, dtype=np.float32)],
        convert_to='mlprogram',
        compute_precision=ct.precision.FLOAT16,
        minimum_deployment_target=ct.target.macOS15,
        compute_units=ct.ComputeUnit.ALL,
        skip_model_load=True,
    )
    # Not `made.save`: it copies the package with its flags, which the walls refuse. It is read where it lies.
    folder = compiled(os.path.realpath(made.package_path))
    try: return packed(folder)
    finally: shutil.rmtree(folder, ignore_errors=True)


def cuts() -> np.ndarray:
    """ input, always the same: noise, shades, and blocky digits that a reader can be sure of."""
    random = np.random.default_rng(1)
    count, _, high, wide = (BATCHES * SHAPE[0], *SHAPE[1:])
    # Which of seven strokes each digit has.
    strokes = (
        'abcdef',
        'bc',
        'abged',
        'abgcd',
        'fgbc',
        'afgcd',
        'afgedc',
        'abc',
        'abcdefg',
        'abfgcd',
    )
    at = {  # top, bottom, left, right of a stroke in a box of 60 x 36
        'a': (0, 8, 0, 36), 'b': (0, 34, 28, 36), 'c': (26, 60, 28, 36), 'd': (52, 60, 0, 36),
        'e': (26, 60, 0, 8), 'f': (0, 34, 0, 8), 'g': (26, 34, 0, 36),
    }  # fmt: skip
    out = np.zeros((count, high, wide, 3), np.float32)
    for i in range(count):
        ground, ink = random.integers(0, 256, 3), random.integers(0, 256, 3)
        out[i] = ground
        if i % 4 == 0:
            out[i] = random.integers(0, 256, (high, wide, 3))
        elif i % 4 == 1:
            out[i] *= np.linspace(0.3, 1, wide, dtype=np.float32)[None, :, None]
        else:
            number = str(random.integers(1, 100))
            left = (wide - 36 * len(number) - 8 * (len(number) - 1)) // 2
            for n, digit in enumerate(number):
                for stroke in strokes[int(digit)]:
                    top, bottom, a, b = at[stroke]
                    x = left + 44 * n
                    out[i, 26 + top : 26 + bottom, x + a : x + b] = ink
        out[i] += random.normal(0, 6, (high, wide, 3))
    return np.clip(out, 0, 255).transpose(0, 3, 1, 2).astype(np.float32).copy()


def compare(data: bytes, form: bytes) -> dict:
    """Both forms' answers on the same cuts. The form is opened as a film would open it."""
    import onnxruntime as ort

    ort.disable_telemetry_events()
    session = ort.InferenceSession(data, providers=['CPUExecutionProvider'])
    spec = types.SimpleNamespace(units=chip._GRAPHICS, name='input', shape=SHAPE, width=WIDTH)
    model = chip.within(OPEN, lambda: chip._Model(spec, form))
    far, same, sure, digits, x = 0.0, 0, 0, 0, cuts()
    for i in range(0, len(x), SHAPE[0]):
        batch = np.ascontiguousarray(x[i : i + SHAPE[0]])
        want = session.run(None, {'input': batch})[0]
        got = chip.within(ANSWER, lambda batch=batch: model.read(batch))
        # `max` would pass over a NaN, so neither side may hold one.
        if not (np.isfinite(want).all() and ((got >= 0) & (got <= 1.001)).all()): raise Unfit('chances')
        far = max(far, float(np.abs(got - want).max()))
        high = want.max(axis=1) >= SURE
        sure += int(high.sum())
        same += int((got.argmax(axis=1) == want.argmax(axis=1))[high].sum())
        digits += int((want.argmax(axis=1) != NOTHING)[high].sum())
    return {'cuts': len(x), 'far': round(far, 5), 'sure': sure, 'same': same, 'digits': digits}


def judged(found: dict) -> None:
    if found['digits'] < DIGITS: raise Unfit(f"too few sure numbers: {found['digits']}")
    if not found['far'] <= FAR or found['same'] != found['sure']:
        raise Unfit(f"answers differ: {found['far']}, {found['same']} of {found['sure']}")


def write(path: Path, data: bytes) -> None:
    """Whole or not at all."""
    half = path.with_name(f'{path.name}.half')
    with open(half, 'wb') as f: f.write(data); f.flush(); os.fsync(f.fileno())
    os.replace(half, path)


def once(source: Path, work: Path) -> tuple[str, bytes]:
    """The form kept in `work` under its hash, or a new one."""
    work.mkdir(parents=True, exist_ok=True)
    for kept in work.glob('*.coreml'):
        data = kept.read_bytes()
        if hashlib.sha256(data).hexdigest() == kept.stem: return kept.stem, data
    data = convert(source)
    if not 0 < len(data) <= MOST: raise Unfit('size')
    name = hashlib.sha256(data).hexdigest(); write(work / f'{name}.coreml', data)
    return name, data


def make(source: Path, work: Path, made: Path) -> dict:
    """The form laid into `made`, only when it answers as its network does."""
    step = 'read'
    try:
        network = source.read_bytes()
        if not 0 < len(network) <= MOST: raise Unfit('size')
        check_onnx(network)
        import onnx
        shaped(onnx.load_model_from_string(network))
        step = 'convert'
        name, form = once(source, work)
        step = 'compare'
        found = compare(network, form)
        judged(found)
    except Exception as error:  # noqa: BLE001 - told as one fixed line
        why = str(error) if isinstance(error, Unfit) else type(error).__name__
        raise Unfit(f'{step}: {why}') from None
    write(made / f'{name}.coreml', form)
    return {**found, 'bar': FAR}


def main(file: str) -> int:
    home = Path(file).resolve().parent; order = json.loads(Path(file).read_text())
    path = lambda p: home / p  # An absolute one stays as it is.
    out = path(order['out']); (out / 'made').mkdir(parents=True, exist_ok=True)
    said = {'v': 1, 'round': order.get('round'), 'part': order.get('part')}
    source = path(order['base']['onnx'])
    if order.get('part') != 'numbers' or not chip.HERE:
        said, code = said | {'state': 'refused', 'line': "A graphics form is made of the number reader alone, on Apple's chip."}, 2
    elif hashlib.sha256(source.read_bytes()).hexdigest() != order['base']['onnx_sha256']:
        said, code = said | {'state': 'refused', 'line': 'The network is not the one named.'}, 2
    else:
        code = 0
        try: said |= {'bars': make(source, path(order['work']) / 'form', out / 'made'), 'state': 'passed', 'line': 'The graphics form is made.'}
        except Unfit as error: said |= {'state': 'failed', 'line': f'No graphics form. {error}.'}
    write(out / 'result.json', json.dumps(said).encode())
    return code


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
