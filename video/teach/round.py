"""round.py <order.json>: one round of teaching by itself. One order in, one result out (<out>/result.json, files in <out>/made); the same order goes on where it stopped.
Leaves by 0 (said what there is to say), 75 (goes on), 2 (refused), 1 (broken). The rules: teach-by-itself.md and rules.py."""
import sys; sys.dont_write_bytecode = True
import datetime, fcntl, hashlib, importlib, json, multiprocessing, os, re, shutil, signal, tarfile, threading, time, traceback
from pathlib import Path

import compare, rules

HERE = Path(__file__).resolve().parent
PARTS = ['numbers', 'puck']  # A third part is one more file in parts/ and its name here.
KNOWN = {'v', 'round', 'part', 'do', 'night', 'until', 'chip', 'code', 'base', 'open', 'games', 'history', 'stock', 'exam', 'lessons', 'work', 'out', 'state', 'beside'}
MOST = 256_000_000  # What one answer of the courier holds.
KEEP_S = 240        # Seconds between two packed states; one is fetched every five minutes.


class Stop(Exception): 'The machine is wanted, or the night is over: what is done is kept.'
class Refused(Exception): 'The order asks for what may not be done.'
class Failed(Exception): 'The round is over without a package.'


def sha(path):
    with open(path, 'rb') as f: return hashlib.file_digest(f, 'sha256').hexdigest()


def write(path, what):
    path = Path(path); tmp = path.with_name(f'{path.name}.{os.getpid()}.tmp')
    with open(tmp, 'w') as f: json.dump(what, f, indent=1); f.flush(); os.fsync(f.fileno())
    os.replace(tmp, path)


def read(path): return json.loads(Path(path).read_text())


class Round:
    """The order, its folders and its end."""
    Refused, Failed = Refused, Failed  # A part has no other way to these: this file runs as the main program.
    def __init__(s, file):
        s.home = Path(file).resolve().parent; s.order = o = read(file); s.began = time.time(); s.ended = threading.Event(); s.why = ''
        if not isinstance(o, dict) or o.get('v') != 1: raise Refused('not an order this program knows')
        if odd := sorted(set(o) - KNOWN): raise Refused(f'the order says more than this program knows: {odd}')
        s.name, s.part, s.do = str(o.get('round')), o.get('part'), o.get('do')
        if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,39}', s.name): raise Refused('the round has no proper name')
        s.out = s.path(o['out']); s.out.mkdir(parents=True, exist_ok=True); s.result = s.out / 'result.json'; (s.out / 'made').mkdir(exist_ok=True)
        s.states, s.packed, s.stepped = int(o.get('state', 0)), time.time(), 0.
        s.kept = {'v': 1, 'round': s.name, 'part': s.part, 'state': 'goes on', 'line': 'Begun.', 'lessons': {}}

    def path(s, p): return Path(p) if os.path.isabs(p) else s.home / p

    def open(s):
        """Everything of the order is looked at before anything is done."""
        o = s.order
        if s.part not in PARTS: raise Refused(f'no such part: {s.part}')
        if s.do not in ('lessons', 'round', 'compare'): raise Refused(f'nothing to do called {s.do}')
        try: s.until = datetime.datetime.fromisoformat(o['until']).timestamp(); assert datetime.datetime.fromisoformat(o['until']).tzinfo
        except (KeyError, TypeError, ValueError, AssertionError): raise Refused('the order has no end time') from None
        if s.until - s.began > rules.AWAY_H * 3600: raise Refused(f'the end lies more than {rules.AWAY_H} hours ahead')
        if sha(HERE / 'judge.py') != rules.JUDGE: raise Refused('the frozen judge is not the frozen judge')
        s.night, s.history, s.base, s.chip = str(datetime.date.fromisoformat(o['night'])), o.get('history', []), o['base'], bool(o.get('chip'))
        for f, h in (('file', 'sha256'), ('onnx', 'onnx_sha256')):
            if sha(s.path(s.base[f])) != s.base[h]: raise Refused("today's weights are not the ones named")
        s.weights, s.onnx, s.taught = s.path(s.base['file']), s.path(s.base['onnx']), set(s.base['taught'])
        s.code, s.sets, s.work, s.lessons = s.path(o['code']), s.path(o['open']) if o.get('open') else None, s.path(o['work']), s.path(o['lessons']) / s.part
        s.games = {g.get('game'): g for g in o.get('games', [])}; s.exam = o.get('exam'); tested = (s.exam or {}).get('games', [])
        for g in [*o.get('games', []), *tested]:
            if why := rules.forbidden(s.part, g, s.taught): raise Refused(why)
        if any(g['side'] == 'exam' for g in s.games.values()): raise Refused('an exam game among the lessons')
        if any(g['side'] != 'exam' for g in tested): raise Refused('a game in the exam that is not an exam game')
        s.work.mkdir(parents=True, exist_ok=True); s.lessons.mkdir(parents=True, exist_ok=True)
        s.lock = (s.work / 'lock').open('w')
        try: fcntl.flock(s.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError: raise Refused('this round is under way already') from None
        s.used = read(s.work / 'used.json')['s'] if (s.work / 'used.json').exists() else 0.
        sys.path[:0] = [str(HERE), str(s.code)]; s.of = importlib.import_module(f'parts.{s.part}')

    def watch(s):
        """SIGTERM or the end time: `check` stops the work at the next small step; what does not listen is cut off within the notice the machine gives."""
        signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGTERM, signal.SIGINT})
        def end(why):
            s.why = s.why or why; s.ended.set(); time.sleep(5.5)
            for p in multiprocessing.active_children(): p.kill()
            os._exit(75)
        threading.Thread(target=lambda: (signal.sigwait({signal.SIGTERM, signal.SIGINT}), end('The machine was wanted.')), daemon=True).start()
        t = threading.Timer(max(0, s.until - 20 - time.time()), end, ['The time was up.']); t.daemon = True; t.start()

    def check(s):
        """To be called every few seconds of work."""
        if s.ended.is_set(): raise Stop(s.why)
        if time.time() - s.began > 30 + getattr(s, 'told_s', 0): s.told_s = time.time() - s.began; s.keep_time()
        if s.used + time.time() - s.began > rules.WORK_H * 3600: raise Failed(f'{rules.WORK_H} hours of work were not enough')

    def keep_time(s): write(s.work / 'used.json', {'s': s.used + time.time() - s.began})

    def folder(s, g, key='folder'): return s.path(g[key])

    def step(s, what, done, of):
        """How far it is, for whoever asks: at most once a second."""
        if time.time() - s.stepped > 1 or done == of: s.stepped = time.time(); write(s.out / 'progress.json', {'step': what, 'done': int(done), 'of': int(of)})

    def make(s, name, what):
        """A file, or a folder as one tar, among what is handed out; whole or not at all."""
        to = s.out / 'made' / name; half = s.out / f'{name}.half'; what = Path(what)
        if what.is_dir():
            with tarfile.open(half, 'w') as t:
                for f in sorted(q for q in what.rglob('*') if q.is_file() and q.name != 'lock' and q.suffix not in ('.tmp', '.half')): t.add(f, str(f.relative_to(what)))
        else: shutil.copy(what, half)
        if half.stat().st_size > MOST: half.unlink(); raise RuntimeError('too large')
        os.replace(half, to); return to

    def pack(s, now=False):
        """The state of the round as one file. Called only where everything it holds belongs together; the last two stay."""
        if not now and time.time() - s.packed < KEEP_S: return
        s.keep_time(); s.states += 1; s.make(f'state-{s.states}', s.work); s.packed = time.time()
        for old in (s.out / 'made').glob('state-*'):
            if int(old.name[6:]) < s.states - 1: old.unlink()

    def say(s, state, line, **more):
        s.kept.update(state=state, line=line, minutes=round((getattr(s, 'used', 0) + time.time() - s.began) / 60, 1), **more); write(s.result, s.kept); print(f'{s.name} {s.part}: {state}: {line}', flush=True)


def whole(r, g): return bool(g.get('folder')) and all((r.folder(g) / n).exists() for n in r.of.NEED)


def use(r): return next((h for h in r.history if h['round'] == r.name and h['part'] == r.part and h.get('exam')), None)


def lesson(r, g, root=None):
    """The lesson of one game, once: made beside, then moved into place whole. Two orders may share the folder."""
    to = (root or r.lessons) / g['game']; note = to / 'lesson.json'
    good = lambda: note.exists() and read(note)['form'] == r.of.FORM  # One of an older form is made anew.
    if good(): return to, read(note)
    if not whole(r, g): return None, None
    with open(to.with_suffix('.lock'), 'w') as lock:
        while True:
            try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB); break
            except OSError: r.check(); time.sleep(.2)
        if not good():
            half = to.with_suffix('.half'); shutil.rmtree(half, ignore_errors=True); shutil.rmtree(to, ignore_errors=True); half.mkdir(parents=True)
            told = r.of.lesson(r, g, half); r.check(); write(half / 'lesson.json', {'game': g['game'], 'form': r.of.FORM, **told}); os.replace(half, to); r.make(f"lesson-{g['game']}.tar", to); print('lesson of', g['game'], json.dumps(told), flush=True)
    return to, read(note)


def look(r):
    """Lessons of every game that has a reading. Returns those of the teaching and of the choosing games that are worth it."""
    out = {'teach': {}, 'choose': {}}; said = r.kept['lessons']
    for name, g in sorted(r.games.items(), key=lambda q: q[1]['side'] != 'teach'):
        r.check(); to, told = lesson(r, g)
        if to is None: said[name] = 'no finished reading'; continue
        said[name] = told if told['worth'] else {**told, 'why': 'too little in it'}
        if told['worth'] and (g['side'] == 'teach' or whole(r, g)): out[g['side']][name] = to
        r.say('goes on', 'Lessons are being made.')
    return out


def enough(r, have):
    """Why no round begins, or ''."""
    done = [h for h in r.history if h['part'] == r.part and h['round'] != r.name]; seen = {g for h in done for g in h['games']} | r.taught; new = sorted(set(have['teach']) - seen)
    if waits := [h['round'] for h in done if h.get('passed') and h['base'] == r.base['sha256'] and not h.get('refused')]: return f'Round {waits[-1]} passed and waits for its review.'
    if len(new) < rules.NEW: return f'{len(new)} new games to learn from; a round needs {rules.NEW}.'
    if not have['choose']: return 'No choosing game has a finished reading.'
    return r.of.enough([read(p / 'lesson.json') for p in have['teach'].values()])


def program(r): return hashlib.sha256(''.join(sha(p) for p in [HERE / 'round.py', HERE / 'rules.py', HERE / 'rules.json', HERE / 'judge.py', *sorted((HERE / 'parts').glob('*.py'))]).encode()).hexdigest()


def teach(r):
    have = look(r); fixed = r.work / 'round.json'
    if r.do == 'lessons': return r.say('lessons', f"Lessons of {len(have['teach']) + len(have['choose'])} games are there.")
    if (r.work / 'over.json').exists(): return r.say(**read(r.work / 'over.json'))
    if not fixed.exists():
        if why := enough(r, have): return r.say('nothing', why)
        write(fixed, {'base': r.base['sha256'], 'program': program(r), 'teach': sorted(have['teach']), 'choose': sorted(have['choose'])})
    f = read(fixed)  # What came later belongs to the next round.
    if f['base'] != r.base['sha256']: raise Refused("today's weights changed since the round began")
    if f['program'] != program(r): raise Refused('the program changed since the round began')
    if gone := [g for g in f['choose'] if g not in r.games or not whole(r, r.games[g])]: raise Refused(f'the choosing games of this round are missing: {gone}')
    r.kept['taught_on'] = f['teach']; made = r.work / 'candidate' / 'made.json'; mine = use(r)
    if mine and not made.exists(): raise Failed('the use was spent and the weights are lost')
    if not made.exists():
        r.of.ready(r); nets = r.work / 'nets'; nets.mkdir(exist_ok=True)
        for run in r.of.RUNS:
            if not (nets / f'{run}.done').exists(): r.say('goes on', f'Teaching, run {run}.'); r.of.teach(r, run, [r.lessons / g for g in f['teach']]); (nets / f'{run}.done').touch(); r.pack(now=True)
        r.say('goes on', 'Choosing.'); shutil.rmtree(r.work / 'candidate', ignore_errors=True); (r.work / 'candidate').mkdir()
        told = r.of.choose(r, [r.games[g] for g in f['choose']])
        if not told['fits']: raise Failed(f"no exam: {told['why']}")
        write(made, {**told, 'weights_sha256': sha(r.work / 'candidate' / r.of.WEIGHTS), 'onnx_sha256': sha(r.work / 'candidate' / r.of.ONNX)}); r.pack(now=True)
    c = read(made); r.kept['before'], r.kept['after'] = {'choosing': c['before']}, {'choosing': c['after']}
    if r.of.AGAIN and not c.get('again'):
        if not (games := again(r, [r.games[g] for g in f['choose']], c)): return r.say('wants reading', 'The choosing games are to be read again with the new weights.', wants=wants(r, c, f['choose']))
        told = r.of.choose_again(r, games)
        if not told['fits']: raise Failed(f"no exam: {told['why']}")
        c['again'] = told; write(made, c)
    examine(r, c, f, mine)


def again(r, games, c):
    """The games with their second reading, if every one was made with this candidate."""
    return games if all(g.get('again') and g.get('again_with') == c['onnx_sha256'] for g in games) else None


def wants(r, c, games): return {'games': games, 'candidate': c['onnx_sha256'], **({'net': r.make(r.of.ONNX, r.work / 'candidate' / r.of.ONNX).name} if r.of.AGAIN else {})}


def examine(r, c, f, mine):
    """One candidate, one set, one time. The use stands in the order's history before a game of the exam is here."""
    if mine is None:
        if r.exam: raise Refused('exam games without a use in the history')
        if any(h['part'] == r.part and h.get('exam') and h['night'] == r.night for h in r.history): return r.say('waits', 'Ready for its exam; this part had one tonight.')
        games, use = rules.next_set(r.part, r.history, r.order.get('stock', []), r.taught)
        if games is None: return r.say('waits', 'Ready for its exam; no unused exam games are left.')
        write(r.work / 'candidate' / 'asked.json', games)
        return r.say('wants exam', f'Ready for its exam, use {use} of {rules.USES} of its games.', wants=wants(r, c, games))
    if mine['candidate'] != c['onnx_sha256']: raise Failed('the use was spent on other weights')
    if sorted(mine['exam']) != sorted(read(r.work / 'candidate' / 'asked.json')): raise Refused('not the exam games this round asked for')
    r.kept['exam'] = {'games': mine['exam'], 'opened': True}
    tested = (r.exam or {}).get('games', [])
    if sorted(g['game'] for g in tested) != sorted(mine['exam']): return r.say('wants exam', 'The use is written down; its games are missing.', wants=wants(r, c, mine['exam']))
    if short := [g['game'] for g in tested if not whole(r, g)]: raise Refused(f'no finished reading of {short}')
    if r.of.AGAIN and not again(r, tested, c): return r.say('wants exam', 'Its games are to be read again with the new weights.', wants=wants(r, c, mine['exam']))
    r.say('goes on', 'The exam.'); before, after, bars = r.of.exam(r, tested); r.kept['before']['exam'], r.kept['after']['exam'] = before, after; r.kept['bars'] = bars
    if missed := [k for k, ok in bars.items() if not ok]: raise Failed('not better in the exam: ' + '; '.join(missed))
    files = {n: r.make(n, r.work / 'candidate' / n) for n in (r.of.WEIGHTS, r.of.ONNX)}; files = {n: {'sha256': sha(p), 'bytes': p.stat().st_size} for n, p in files.items()}
    write(r.out / 'made' / 'package.json', {'round': r.name, 'part': r.part, 'files': files, 'instead_of': r.base['onnx_sha256'], 'taught': sorted(r.taught | set(f['teach'])), 'settings': c['settings'], 'before': r.kept['before'], 'after': r.kept['after'], 'bars': bars, 'exam': r.kept['exam'], 'program': f['program']})
    over(r, 'passed', f'New weights of {r.part} are ready for review.', exam=r.kept['exam'], package=files)


def over(r, state, line, **more):
    """The last word of a round: said the same again if it is asked again. The weights of a failed one go."""
    said = {'state': state, 'line': line, **{k: r.kept[k] for k in ('taught_on', 'before', 'after', 'bars') if k in r.kept}, **{k: v for k, v in more.items() if v}}; write(r.work / 'over.json', said)
    for n in ('nets', 'candidate', 'chance', 'exam'): shutil.rmtree(r.work / n, ignore_errors=True)
    for f in (r.out / 'made').glob('*'):
        if f.name.startswith('state-') or state != 'passed' and not f.name.startswith('lesson-'): f.unlink()
    r.say(**said)


def done(r):
    """What the next turn needs, if there is one."""
    r.keep_time()
    if r.kept['state'] in ('goes on', 'wants reading', 'wants exam', 'waits'): r.pack(now=True)


def main(file):
    r = None
    try:
        r = Round(file); r.say('goes on', 'Begun.'); r.open(); r.watch(); r.check(); (compare.turn if r.do == 'compare' else teach)(r); done(r); return 0
    except Stop as e: r.say('goes on', f'{e} What is done is kept.'); done(r); return 75
    except Failed as e: over(r, 'failed', f'{e}.', exam=r.kept.get('exam')); return 0
    except Refused as e:
        if r is None: print('refused:', e); return 2
        r.say('refused', f'{e}.'); return 2
    except Exception as e:
        if r is None: print('refused: the order cannot be read:', type(e).__name__); return 2
        if r.ended.is_set(): r.say('goes on', f'{r.why} What is done is kept.'); return 75
        traceback.print_exc(); r.say('broken', f'{type(e).__name__} in {traceback.extract_tb(e.__traceback__)[-1].name}.'); return 1


if __name__ == '__main__':
    code = main(sys.argv[1]); sys.stdout.flush(); sys.stderr.flush()
    for p in multiprocessing.active_children(): p.kill()
    os._exit(code)
