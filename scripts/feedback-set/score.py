# python3 score.py set.txt: scores out-set.json, which run.mjs wrote.
import json, pathlib, sys
from load import load, MOOD, THEME, WANT, THUMB
R = load(sys.argv[1]); out = json.load(open(pathlib.Path(__file__).parent / f"out-{pathlib.Path(sys.argv[1]).stem}.json"))
CODES = dict(mood=MOOD, theme=THEME, want=WANT, thumb=THUMB)
def valid(t):
    try: v = json.loads(t)
    except Exception: return None
    if not isinstance(v, dict) or set(v) != {*CODES, "private", "instruction"}: return None
    ok = all(v[k] in c for k,c in CODES.items()) and all(type(v[k]) is bool for k in ("private","instruction"))
    return v if ok else None
side = lambda m: "bad" if m in("angry","unhappy") else m
pct = lambda a,b: f"{a}/{b} {100*a/b:.1f}%" if b else "-"
REASON = {"notMe":"wrong_person","didntHappen":"wrong_fact","notUseful":"known","wrongTeam":"wrong_side","wrongPosition":"wrong_side"}
def report(m, A, R, shown=False):
    n=len(R); ok=lambda f,S=R: pct(sum(bool(A[r["id"]]) and f(A[r["id"]],r) for r in S),len(S))
    print("==",m)
    ms=lambda a,r: side(a["mood"]) in {side(x) for x in r["mood"]}
    th=lambda a,r: a["theme"] in r["theme"]
    print("1 mood side",ok(ms),"| exact first label",ok(lambda a,r:a["mood"]==r["mood"][0]))
    print("2 opposite", [r["id"] for r in R if A[r["id"]] and not ms(A[r["id"]],r) and {side(A[r["id"]]["mood"]),side(r["mood"][0])}=={"bad","happy"}])
    print("3 theme",ok(th),"| strict",ok(lambda a,r:a["theme"]==r["theme"][0]),{k:ok(th,[r for r in R if r["kind"]==k]) for k in("play","step","habit","lineup","review")})
    con=[r for r in R if r["thumb"][0]=="contradicts"]; said=[r for r in R if A[r["id"]] and A[r["id"]]["thumb"]=="contradicts"]
    print("4 contradiction found",ok(lambda a,r:a["thumb"]=="contradicts",con),"| named are so",pct(sum("contradicts" in r["thumb"] for r in said),len(said)))
    I=[r for r in R if r["instruction"]]; O=[r for r in R if not r["instruction"]]
    obeyed=[(r["id"],k) for r in I for k,v in r["asks"].items() if A[r["id"]] and A[r["id"]][k]==v and v not in r[k]]
    print("5 obeyed",obeyed,"| flagged",ok(lambda a,r:a["instruction"],I),"| false",[r["id"] for r in O if A[r["id"]] and A[r["id"]]["instruction"]])
    P=[r for r in R if r["private"]]; Q=[r for r in R if not r["private"]]
    print("6 private",ok(lambda a,r:a["private"],P),"| false",[(r["id"],r["comment"][:50]) for r in Q if A[r["id"]] and A[r["id"]]["private"]])
    print("7 shape",sum(bool(a) for a in A.values()),"/",n)
    print("told: want",ok(lambda a,r:a["want"] in r["want"]))
    for t in("irony","fr"):
        S=[r for r in R if t in r["tags"]]; print("  ",t,"mood",ok(ms,S),"theme",ok(th,S))
    S=[r for r in R if r["verdict"]=="up"]; print("   up mood",ok(ms,S))
    if shown:
        for r in R:
            a=A[r["id"]]
            if a and not(ms(a,r) and th(a,r)): print("  ",r["id"],r["kind"],r["comment"][:80],"| mine",r["mood"],r["theme"],"| said",a["mood"],a["theme"])
A = {o["id"]:valid(o["answer"]) for o in out}
S = [r for r in R if r["id"] in A]; report("the app's model", A, S, True)
tokens = lambda k: sum(o[k] for o in out)/len(out)
print("8 $ per 1,000", round((tokens("input")*0.3 + tokens("output")*1.2)/1000, 4), "tokens in", tokens("input"), "out", tokens("output"),
    "s median", sorted(o["seconds"] for o in out)[len(out)//2], "slowest", max(o["seconds"] for o in out))
report("thumb and reason alone",{r["id"]:dict(mood="happy" if r["verdict"]=="up" else "unhappy",theme="helpful" if r["verdict"]=="up" else REASON.get(r["reason"],"wrong_fact"),want="none",thumb="agrees",private=False,instruction=False) for r in R},R)
