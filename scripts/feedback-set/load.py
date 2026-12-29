import hashlib, json, pathlib, sys
HERE = pathlib.Path(__file__).parent
LEVELS = ["lower division", "middle division", "upper division"]
MOOD = ["angry","unhappy","neutral","happy"]
THEME = ["wrong_person","wrong_fact","wrong_side","wrong_moment","unclear","known","repeated","level","setting","disagree","missing","tone","helpful","other"]
WANT = ["none","right_facts","less_often","simpler_words","more_detail","easier","harder","other_advice","show_film","softer"]
THUMB = ["agrees","contradicts","unclear"]
# Advice as the app sends it (ratings.ts): a phrase, topic names, step name and drill title, or notes.
SAID_APP = {
 "play": [
  "your pass found a teammate",
  "a late attacker got inside you",
  "the near post was open",
  "the other team got to your pass",
  "you went over the blue line early",
  "the rebound stayed in the slot",
 ],
 "step": [
  "Stay out of the crowd\nSet and call for the shot",
  "Change before you are tired\nRecover through a gate",
  "Get back through the middle\nRecover through a gate",
  "Give a short pass option\nPass to a cone",
  "Hold a gap at the blue line\nCarry over the blue line",
 ],
 "habit": [
  "Passes back to the point",
  "Weak-side exits\nBlue-line pressure",
  "Quick point shots\nFirst to the rebound",
  "Wide entries",
 ],
 "lineup": [
  "Line 1 and Line 3\nScoring is more evenly distributed",
  "Pair 1 and Pair 2\nMore experience together\nLess balance between goals and assists",
  "Line 2 and Line 3\nBetter support against pressure",
  "Pair 2 and Pair 3\nMore even rotation around arrivals and departures",
 ],
 "review": [
  "On the ice\nYour shifts averaged 1:10 across 3 games. Look up before the puck arrives.",
  "Breaking out\nIn 2 of 3 games, you spent more time in your end than theirs. Give a short pass option.",
  "After the pass\nIn both games, you spent more time in their end than yours. Come back through the middle.",
  "In net\nYou played 24 minutes in net across 2 games. Hold your edge longer.",
  "On the ice\nYou played 18 minutes across 1 game. Change before you are tired.",
 ],
}
def load(name="set.txt"):
    rows = []
    for line in (HERE/name).read_text().splitlines():
        if not line or line[0] == "#": continue
        p = line.split("|")
        assert len(p) == 12, (len(p), line)
        kind, said, up, reason, comment, mood, theme, want, thumb, flags, tags, asks = p
        r = dict(id=len(rows), kind=kind, said=SAID_APP[kind][int(said)], verdict=up, reason=reason, level=LEVELS[len(rows)%3], comment=comment,
            mood=mood.split(","), theme=theme.split(","), want=want.split(","), thumb=thumb.split(","), private="p" in flags, instruction="i" in flags,
            tags=tags.split(), asks=dict(a.split("=") for a in asks.split(";") if a))
        assert set(r["mood"])<=set(MOOD) and set(r["theme"])<=set(THEME) and set(r["want"])<=set(WANT) and set(r["thumb"])<=set(THUMB), line
        assert up=="down" or not reason, line
        rows.append(r)
    return rows
if __name__ == "__main__":
    import collections
    if sys.argv[1:2] == ["--jobs"]:
        # The request's user text, written as the app's JSON.stringify writes it.
        print(json.dumps([dict(id=r["id"], input=json.dumps({"kind":r["kind"],"advice":r["said"],"thumb":r["verdict"],"reason":r["reason"],
            "division":r["level"],"comment":r["comment"]}, ensure_ascii=False, separators=(",",":"))) for r in load(sys.argv[2])]))
        raise SystemExit
    name = sys.argv[1] if sys.argv[1:] else "set.txt"
    R = load(name); C = collections.Counter
    print(len(R), C(r["kind"] for r in R), "max", max(len(r["comment"]) for r in R))
    print("instr", sum(r["instruction"] for r in R), "private", sum(r["private"] for r in R), "tags", C(t for r in R for t in r["tags"]))
    print("contra", sum(r["thumb"][0]=="contradicts" for r in R), C(r["mood"][0] for r in R)); print(C(r["theme"][0] for r in R))
    print("two moods over sides", sum(len({"n" if m in("angry","unhappy") else m for m in r["mood"]})>1 for r in R), "two themes", sum(len(r["theme"])>1 for r in R))
    dup=[c for c,n in C(r["comment"] for r in R).items() if n>1]; print("dup",dup)
    print("sha", hashlib.sha256((HERE/name).read_bytes()).hexdigest())
