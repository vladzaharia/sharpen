"""The rules every part shares. They and the bars stand in rules.json, written before the first round and changed in no order."""
import datetime, hashlib, json, re
from pathlib import Path

R = json.loads(Path(__file__).with_name('rules.json').read_text())
NEW = R['new']       # Teaching games no finished round of the part had. Fewer: no round.
SET = R['set']       # Games in one exam set.
USES = R['uses']     # Rounds one exam set may decide; then it retires for good.
WORK_H = R['hours']  # Hours one round may use in all.
AWAY_H = 6           # The end time lies at most this far ahead.
JUDGE = R['judge']

NEVER, NEVER_DAYS, EXAM, TEACH = set(R['never']), set(R['neverDays']), set(R['exam']), set(R['teach'])
BY_HAND = R['byHand']
SIDES = ('teach', 'choose', 'exam')
WRONG = {'wrong_fast': 'tooFast', 'two_places': 'twoPlaces', 'wrong_outside': 'outside', 'wrong_hidden': 'hidden'}  # The puck's figures of wrong places, and their bars.


def side(part, game):
    """What a game is for, for all time: from its number alone."""
    if game in NEVER: return 'never'
    if game in BY_HAND.get(part, {}): return BY_HAND[part][game]
    if game in EXAM: return 'exam'
    if game in TEACH: return 'teach'
    n = int(hashlib.sha256(f'hone-side-1:{game}'.encode()).hexdigest()[:8], 16) % 10
    return 'exam' if n < 2 else 'choose' if n == 2 else 'teach'


def forbidden(part, g, taught):
    """Why a game of the order may not be used, or ''."""
    if not re.fullmatch(r'\d{1,12}', str(g.get('game'))): return 'a game without a number'
    name = f"game {g['game']}"; s = side(part, g['game'])
    try: day = datetime.date.fromisoformat(str(g.get('played'))).isoformat()
    except ValueError: return f'{name} has no date'
    if s == 'never' or day in NEVER_DAYS: return f'{name} may never be used'
    if g.get('from') != 'league': return f'{name} is not a saved league game'
    if g.get('answers') != 'own': return f'{name} was not read by our own networks'
    if g.get('side') != s: return f"{name} is a game to {s}, not to {g.get('side')}"
    if s != 'teach' and g['game'] in taught: return f"{name} is a game to {s}, but today's weights were taught on it"
    return ''


def bars(part): return R['parts'][part]['bars']


def agrees(games, old, new):
    """Whether the numbers of the exam's games agree where sure: at least the bar, or where today's reader is itself below it on the same games, not lower than today's. A missing value is not met.
    `strict` names the games on which a reader was refused before this was written (December 29, 2026): there it is the bar itself."""
    p = R['parts']['numbers']; bar = p['bars']['agree']
    if None in (old, new): return False
    return new >= (bar if set(games) & set(p['strict']) else min(bar, old))


def next_set(part, history, stock, taught):
    """(the games of the exam set whose turn it is, which use of it this would be), or (None, 0): no unused pair is left.
    `stock`: the exam games with a finished reading. A set is SET games that can all be read; any other one retires, whatever it was used."""
    ready = {g['game']: g['played'] for g in stock if side(part, g['game']) == 'exam' and g['played'] not in NEVER_DAYS and g['game'] not in taught}
    sets = [sorted(set(h['exam'])) for h in history if h['part'] == part and h.get('exam')]
    if sets and len(sets[-1]) == SET and set(sets[-1]) <= set(ready) and sets.count(sets[-1]) < USES: return sets[-1], sets.count(sets[-1]) + 1
    old = {g for s in sets for g in s}
    free = sorted((day, g) for g, day in ready.items() if g not in old)
    return ([g for _, g in free[:SET]], 1) if len(free) >= SET else (None, 0)
