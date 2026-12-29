"""python -m teach.server: takes the files of one order, starts round.py on them and hands out what it lays down. Like the film program's doors (video/processor/server.py), but a process of its own, behind teach.sb.

PUT  /give/<n>    a file in pieces: X-Hone-At where the piece begins, X-Hone-Object the SHA-256 of the whole file, X-Hone-Last: 1 on the last one
POST /run         the order (TeachOrder): 202, 409 when one is there already, 400 when it is not one
GET  /status      running (step, done, of, checkpoint, files), complete (files, said) or failed (error)
GET  /made/<name> a file that the status names
Nothing given is opened before its size and SHA-256 are right, and nothing that could hold a program of its own: no pickle, by name or by its bytes."""
import fcntl, hashlib, hmac, json, os, re, secrets, shutil, signal, struct, subprocess, sys, tarfile, tempfile, threading, zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from socket import socket
from socketserver import BaseServer

HERE = Path(__file__).resolve().parent
ROUND = HERE / 'round.py'
FORM = HERE / 'form.py'  # The turn `do: "form"`.
ORDER = 1 << 20             # Bytes of an order.
FILES, WHOLE = 1000, 8e9    # How many files, and the most bytes of one.
KEYS = {'v', 'round', 'part', 'do', 'night', 'until', 'chip', 'base', 'games', 'exam', 'history', 'stock', 'lessons', 'open', 'state', 'beside'}
GAME = re.compile(r'head\.json|numbers\.json|crops\.jsonl|solver\.json|periods\.json|puck\.npz|numbers-\d{1,3}\.tar|record\.tar')
PLAIN = ('.json', '.jsonl', '.npz', '.npy', '.safetensors', '.onnx', '.tar', '.done')
MADE = re.compile(r'[a-z0-9][a-z0-9.-]{0,79}')
SHA = re.compile(r'[0-9a-f]{64}')
SAID = ('state', 'line', 'wants', 'before', 'after', 'bars', 'taught_on', 'counts', 'verdict')


class Wrong(Exception): 'The order or one of its files is not what it should be: the word says which.'


def sha(path):
    with open(path, 'rb') as f: return hashlib.file_digest(f, 'sha256').hexdigest()


def claim(f, at, size):
    """The disk for the next piece, now, or OSError."""
    if hasattr(os, 'posix_fallocate'): return os.posix_fallocate(f.fileno(), at, size)
    fcntl.fcntl(f.fileno(), getattr(fcntl, 'F_PREALLOCATE', 42), struct.pack('IiqqQ', 4, 3, 0, size, 0))


class Given:
    """One file as it comes."""
    def __init__(s, path, sha): s.path, s.sha, s.have, s.done, s.lock = path, sha, 0, False, threading.Lock(); path.touch()

    def put(s, at, size, last, body):
        end = at + size
        if s.done: return 409 if end > s.have or last and end != s.have else drain(body, size)  # Sent again: the answer was lost.
        if at > s.have or end > WHOLE: return 409
        with s.path.open('r+b') as f:
            if end > s.have:
                try: claim(f, s.have, end - s.have)
                except OSError: return 507
            f.seek(at); left = size
            while left:
                if not (some := body.read(min(left, 1 << 18))): return 400
                f.write(some); left -= len(some)
        s.have = max(s.have, end)
        if last:
            if end < s.have or sha(s.path) != s.sha: s.have = 0; s.path.write_bytes(b''); return 400
            s.done = True
        return 204


def drain(body, size):
    while size and (some := body.read(min(size, 1 << 18))): size -= len(some)
    return 204


# ---- from what was given to the folders of round.py ---------------------------

# The first bytes of each ending that has its own. `.npz`, `.safetensors`, `.done` and tar are looked at below.
STARTS = {'.json': (b'{', b'['), '.jsonl': (b'{', b'['), '.npy': b'\x93NUMPY', '.onnx': b'\x08', '.gz': b'\x1f\x8b'}


def plain(path, name):
    """The bytes are what the name says: numbers, pictures or text, nothing that runs when it is opened.

    Only known forms go in. A name without an ending, as a state's, is a tar; any other ending is refused."""
    with open(path, 'rb') as f: head = f.read(262)
    end = Path(name).suffix
    if end == '.npz':
        try:
            with zipfile.ZipFile(path) as z: good = all(q.endswith('.npy') and z.open(q).read(6) == b'\x93NUMPY' for q in z.namelist())
        except (zipfile.BadZipFile, NotImplementedError): good = False
    elif end == '.safetensors': good = head[8:9] == b'{' and int.from_bytes(head[:8], 'little') < os.path.getsize(path)
    elif end == '.done': good = not head
    elif end in ('.tar', ''): good = head[257:262] == b'ustar'
    else: good = end in STARTS and (head.startswith(STARTS[end]) or end == '.jsonl' and not head)
    if not good: raise Wrong('not_plain')


def unpack(path, to, record=False):
    """Only plain files with plain names go in; links, devices and ways out do not."""
    to.mkdir(parents=True, exist_ok=True)
    total = 0  # A sparse member says far more than the archive holds: none, and the sum has a limit.
    try:
        with tarfile.open(path, 'r:') as t:
            for m in t:
                parts = m.name.split('/')
                if m.isdir() and record: continue
                total += m.size
                if not m.isfile() or m.issparse() or total > WHOLE or len(parts) > 4 or not all(re.fullmatch(r'[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}', q) for q in parts): raise Wrong('wrong_archive')
                if parts[0] != 'record' if record else Path(m.name).suffix not in PLAIN: raise Wrong('not_plain')
                f = to / m.name; f.parent.mkdir(parents=True, exist_ok=True)
                with t.extractfile(m) as a, f.open('xb') as b: shutil.copyfileobj(a, b, 1 << 20)
                plain(f, m.name)
    except (tarfile.TarError, OSError, EOFError): raise Wrong('wrong_archive') from None


class Files:
    """The files an order names, each looked at before it is used, each used once."""
    def __init__(s, given): s.given = given

    def take(s, g, names):
        if not (isinstance(g, dict) and set(g) == {'file', 'name', 'bytes', 'sha256'} and type(g['file']) is int and isinstance(g['name'], str) and re.fullmatch(names, g['name'])): raise Wrong('wrong_order')
        f = s.given.pop(g['file'], None)
        if f is None or not f.done: raise Wrong('missing_input')
        if g['bytes'] != f.path.stat().st_size or g['sha256'] != f.sha: raise Wrong('wrong_input')  # `done` only with the right hash.
        plain(f.path, g['name']); return f.path

    def put(s, g, to, names=None):
        """A file in its place, an archive unpacked. The cuts of a game stay packed: they are read as they are."""
        f = s.take(g, names or GAME.pattern); name = g['name']
        if not name.endswith('.tar') or name.startswith('numbers-'): to.mkdir(parents=True, exist_ok=True); f.rename(to / name); return
        unpack(f, to, name == 'record.tar'); f.unlink()


def lay(o, given, root):
    """The order as round.py knows it: folders where the app says files."""
    have = Files(given); base = o['base']
    if not isinstance(base, dict) or set(base) != {'net', 'onnx', 'taught'}: raise Wrong('wrong_order')
    said = {k: v for k, v in o.items() if k not in ('base', 'games', 'exam', 'lessons', 'open', 'state')}
    for k, name in (('net', 'today.safetensors'), ('onnx', 'today.onnx')): plain(f := have.take(base[k], r'[A-Za-z0-9._-]{1,80}'), name); f.rename(root / name)
    said['base'] = {'file': str(root / 'today.safetensors'), 'sha256': base['net']['sha256'], 'onnx': str(root / 'today.onnx'), 'onnx_sha256': base['onnx']['sha256'], 'taught': base['taught']}
    def game(g):
        if not re.fullmatch(r'\d{1,12}', str(g['game'])): raise Wrong('wrong_order')
        out = {k: v for k, v in g.items() if k not in ('files', 'again', 'floor')}
        for k, folder, under in (('files', 'folder', 'games'), ('again', 'again', 'again'), ('floor', 'floor', 'floor')):
            if some := g.get(k):
                out[folder] = str(root / under / g['game'])
                for q in some: have.put(q, root / under / g['game'])
        return out
    said['games'] = [game(g) for g in o['games']]
    if o.get('exam'): said['exam'] = {**o['exam'], 'games': [game(g) for g in o['exam']['games']]}
    if b := o.get('beside'):  # The networks that a comparison of the puck opens beside today's.
        said['beside'] = {**b, 'readings': {role: {**q} for role, q in b['readings'].items() if role in ('old', 'new', 'floor')}}
        for role, q in said['beside']['readings'].items():
            if g := q.get('onnx'): f = have.take(g, r'[A-Za-z0-9._-]{1,80}'); plain(f, 'x.onnx'); f.rename(root / f'{role}.onnx'); q['onnx'] = str(root / f'{role}.onnx')
    for q in o['lessons']:
        f = have.take(q, r'lesson-\d{1,12}\.tar'); unpack(f, root / 'lessons' / o['part'] / q['name'][7:-4]); f.unlink()
    if o.get('open'): f = have.take(o['open'], r'[A-Za-z0-9._-]{1,80}'); unpack(f, root / 'open'); f.unlink(); said['open'] = str(root / 'open')
    if o.get('state'): f = have.take(o['state'], r'state-\d{1,6}'); unpack(f, root / 'work'); f.unlink(); said['state'] = int(o['state']['name'][6:])
    return {**said, 'code': str(HERE.parent), 'lessons': str(root / 'lessons'), 'work': str(root / 'work'), 'out': str(root / 'out')}


# ---- the server ---------------------------------------------------------------

class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(s, at, token, root):
        if isinstance(at, socket): BaseServer.__init__(s, at.getsockname()[:2], Handler); s.socket = at; s.server_name, s.server_port = s.server_address
        else: super().__init__(at, Handler)
        s.authorization, s.program, s.root = b'Bearer ' + token.encode(), secrets.token_hex(8), root
        s.lock, s.given, s.hashes, s.over, s.started, s.child = threading.Lock(), {}, {}, None, False, None; (root / 'given').mkdir()

    def give(s, n, name, at, size, last, body):
        with s.lock:
            if s.started: return 409
            f = s.given.get(n)
            if f is None or f.sha != name and not f.done: f = s.given[n] = Given(s.root / 'given' / str(n), name); f.path.write_bytes(b'')
            elif f.sha != name: return 409
        if not f.lock.acquire(blocking=False): return 409
        try: return f.put(at, size, last, body)
        finally: f.lock.release()

    def run(s, order):
        if set(order) - KEYS or KEYS - {'exam', 'open', 'state', 'beside'} - set(order) or not all(isinstance(order[k], list) for k in ('games', 'history', 'stock', 'lessons')) or not re.fullmatch(r'[a-z]{1,16}', str(order['part'])): return 400
        with s.lock:
            if s.started: return 409
            s.started = True
        threading.Thread(target=s.work, args=(order,)).start(); return 202

    def work(s, order):
        try:
            try: laid = lay(order, dict(s.given), s.root)
            except (KeyError, TypeError, AttributeError, ValueError): raise Wrong('wrong_order') from None
            (s.root / 'order.json').write_text(json.dumps(laid)); shutil.rmtree(s.root / 'given')
            with s.lock:
                if s.over: return
                # The file behind the environment's link, and its libraries by name: behind the walls the link is not followed.
                s.child = subprocess.Popen([sys.executable, '-B', str(FORM if order.get('do') == 'form' else ROUND), str(s.root / 'order.json')], cwd=s.root, stdin=subprocess.DEVNULL)
            code = s.child.wait(); f = s.root / 'out' / 'result.json'
            if code not in (0, 1, 2, 75) or not f.exists(): raise Wrong('teaching_broke_off')
            said = json.loads(f.read_text()); said = {k: said[k] for k in SAID if k in said}
            if 'wants' in said: said['wants'] = {k: said['wants'][k] for k in ('games', 'candidate')}
            over = {'state': 'complete', 'files': s.files(), 'said': said}
        except Wrong as e: over = {'state': 'failed', 'error': str(e)}
        except Exception: over = {'state': 'failed', 'error': 'teaching_fault'}
        with s.lock: s.over = s.over or over

    def files(s, now=False):
        """What lies ready, whole: the newest state alone, the lessons, and at the end the rest."""
        made = s.root / 'out' / 'made'; names = sorted(f.name for f in made.glob('*') if MADE.fullmatch(f.name)) if made.exists() else []; states = sorted((n for n in names if n.startswith('state-')), key=lambda n: int(n[6:]))
        out = []
        for n in [*(q for q in names if q.startswith('lesson-') or not now and not q.startswith('state-')), *states[-1:]]:
            try:
                size = (made / n).stat().st_size
                if n not in s.hashes: s.hashes[n] = sha(made / n)
            except FileNotFoundError: continue  # An old state just went.
            out.append({'name': n, 'bytes': size, 'sha256': s.hashes[n]})
        return out

    def status(s):
        if s.over: return s.over
        if not s.started: return {'state': 'empty'}
        try: step = json.loads((s.root / 'out' / 'progress.json').read_text())
        except (OSError, ValueError): step = {'step': 'Unpacking.', 'done': 0, 'of': 1}
        files = s.files(now=True); state = [f for f in files if f['name'].startswith('state-')]
        return {'state': 'running', **step, **({'checkpoint': state[0]} if state else {}), 'files': [f for f in files if f not in state]}

    def end(s):
        """The round is told, and has the time it needs to lay its state down."""
        with s.lock: s.over = s.over or {'state': 'failed', 'error': 'stopped'}; p = s.child
        if p and p.poll() is None:
            p.send_signal(signal.SIGTERM)
            try: p.wait(6.5)
            except subprocess.TimeoutExpired: p.kill()


class Handler(BaseHTTPRequestHandler):
    timeout, protocol_version = 60, 'HTTP/1.1'
    def log_message(s, *_): pass
    def send_error(s, code, *_): s.reply(code)
    def handle_expect_100(s): return True  # Only once the bearer is known to be right.

    def parse_request(s):
        if not super().parse_request(): return False
        s.close_connection = True; said = s.headers.get_all('Authorization', [])
        if len(said) != 1 or not hmac.compare_digest(said[0].encode('latin1'), s.server.authorization): s.reply(401); return False
        if 'Transfer-Encoding' in s.headers or s.headers.defects: s.reply(400); return False
        if s.headers.get('Expect', '').lower() == '100-continue': s.send_response_only(100); s.end_headers()
        return True

    def head(s, code, size, kind):
        s.send_response_only(code)
        if code != 204: s.send_header('Content-Length', str(size))
        for k, v in (('Content-Type', kind), ('Cache-Control', 'no-store'), ('X-Hone-Program', s.server.program), ('Connection', 'close')): s.send_header(k, v)
        s.end_headers()

    def reply(s, code, what=None): body = json.dumps(what, separators=(',', ':')).encode() if what else b''; s.head(code, len(body), 'application/json'); s.wfile.write(body)

    def one(s, name, form):
        got = s.headers.get_all(name, []); return got[0] if len(got) == 1 and re.fullmatch(form, got[0]) else None

    def do_PUT(s):
        n = re.fullmatch(r'/give/(0|[1-9]\d{0,2})', s.path); at, size, name, last = s.one('X-Hone-At', r'\d{1,11}'), s.one('Content-Length', r'[1-9]\d{0,11}'), s.one('X-Hone-Object', SHA), s.headers.get_all('X-Hone-Last', [])
        if not n: return s.reply(404)
        if s.client_address[0] not in ('127.0.0.1', '::1'): return s.reply(403)
        if None in (at, size, name) or last not in ([], ['1']): return s.reply(400)
        s.reply(s.server.give(int(n[1]), name, int(at), int(size), bool(last), s.rfile))

    def do_POST(s):
        size = int(s.one('Content-Length', r'[1-9]\d{0,11}') or 0)
        if s.path != '/run': return s.reply(404)
        if not size or size > ORDER: return s.reply(413 if size else 411)
        try: order = json.loads(s.rfile.read(size)); assert isinstance(order, dict)
        except (ValueError, RecursionError, AssertionError): return s.reply(400)
        s.reply(s.server.run(order))

    def do_GET(s):
        if s.path == '/status': return s.reply(200, s.server.status())
        name = s.path.removeprefix('/made/'); f = s.server.root / 'out' / 'made' / name
        if s.path == name or name not in s.server.hashes: return s.reply(404)
        try: file = f.open('rb')
        except FileNotFoundError: return s.reply(404)
        with file: s.head(200, os.fstat(file.fileno()).st_size, 'application/octet-stream'); shutil.copyfileobj(file, s.wfile, 1 << 20)


def main():
    token, handed = os.environ.pop('HONE_RUN_TOKEN', ''), os.environ.pop('HONE_SOCKET', '')
    if not token: raise SystemExit('missing_run_token')
    at = ('127.0.0.1', int(os.environ.pop('HONE_PORT', 0)))
    if handed:  # The courier's socket, under a number that no program started from here inherits.
        n = int(handed); at = socket(fileno=os.dup(n)); nothing = os.open(os.devnull, os.O_RDONLY); os.dup2(nothing, n); os.close(nothing)
    def gone(*_): raise KeyboardInterrupt
    with tempfile.TemporaryDirectory() as root, Server(at, token, Path(root).resolve()) as server:
        signal.signal(signal.SIGTERM, gone)
        if not handed: print(server.server_port, flush=True)
        try: server.serve_forever()
        except KeyboardInterrupt: pass
        finally: server.end()


if __name__ == '__main__': main()
