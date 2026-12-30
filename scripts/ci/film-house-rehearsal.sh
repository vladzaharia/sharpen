#!/bin/bash
# Rehearses video/places/own/setup.sh on a throwaway Mac of GitHub's: it makes accounts, a daemon
# and power settings, takes them all away again, and so runs nowhere else. The commits it installs
# are its own, in a repository of its own. Nothing it starts may reach the real app.
set -Eeuo pipefail

[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] &&
    [ "$(uname -sm)" = "Darwin arm64" ] || {
    echo "Only for a throwaway Mac of GitHub's." >&2
    exit 1
}

CHECKOUT=$(pwd -P)
TMP=$(cd "${RUNNER_TEMP:?}" && pwd -P)
WORK=$TMP/work
BARE=/private/var/hone-ci.git
LABEL=here.sharpen.hone-courier
SHARED=/Users/Shared/hone-courier
LIVE=/opt/hone/live
SAID=$TMP/said
ANSWERS=$TMP/answers
ANSWERS_PORT=8799
NOTE=
READING=
STEP=start
UIDS=

report() {
    status=$?
    set +e
    [ "$status" = 0 ] && return
    echo "FAILED at: $STEP"
    echo "::group::What was said last"
    cat "$SAID"
    for log in trial courier follow; do
        echo "--- $log.log"
        sudo cat "/var/log/hone-courier/$log.log"
    done
    echo "--- the courier, as launchd and the folder show it"
    sudo launchctl print "system/$LABEL"
    sudo ls -la /var/log/hone-courier
    echo "--- the updater, as launchd and its folder show it"
    sudo launchctl print "system/$LABEL.follow" | grep -E 'state =|runs =|last '
    sudo ls -la /opt/hone /opt/hone/new /opt/hone/kept/follow
    for file in kept/follow/said kept/follow/clear record live/commit; do
        echo "--- $file"
        sudo cat "/opt/hone/$file"
    done
    echo "--- processes of accounts made here, and of the set-up and the updater"
    ps -axo uid=,pid=,ppid=,lstart=,command= |
        awk '($1 >= 401 && $1 < 500) || /[s]etup\.sh|[n]ext\.sh|[\/]opt\/hone/'
    echo "::endgroup::"
}
trap 'report; [ -z "${ANSWERING:-}" ] || kill "$ANSWERING"' EXIT

step() { # name, function
    STEP=$1
    NOTE=
    : >"$SAID"
    "$2"
    echo "ok: $STEP${NOTE:+ ($NOTE)}"
}

# Runs the set-up as a person does, with sudo from the everyday account. All it says is shown.
# A courier that just started holds the game lock while it cleans up, and the set-up then says a
# game is being read. It is asked again, as it says to, except where a game is what is rehearsed.
# So it is after a run that was cut off: what that one had started holds its lock until it ends.
setup() {
    local status left=30
    while :; do
        status=0
        (cd / && sudo sh "$TMP/setup.sh" "$@") </dev/null >"$SAID" 2>&1 || status=$?
        if [ -n "$READING" ] || [ "$left" = 0 ] ||
            ! { said "A game is being read" || said "Another set-up is under way"; }; then
            break
        fi
        echo "setup.sh $*: a lock is held, asked again"
        sleep 2
        left=$((left - 1))
    done
    echo "::group::setup.sh $*"
    cat "$SAID"
    echo "::endgroup::"
    return "$status"
}

said() { grep -qF -- "$1" "$SAID"; }

# A `!` line does not stop a script, so what must fail is asked here, with the reason it gives.
refuses() { # reason, setup words
    local reason=$1
    shift
    if setup "$@"; then
        echo "setup.sh $* was not refused" >&2
        return 1
    fi
    said "$reason"
}

running() { grep -q 'state = running' <<<"$(sudo launchctl print "system/$LABEL" 2>/dev/null)"; }

runs_within() { # seconds
    local left=$1
    until running; do
        [ "$left" -gt 0 ] || return 1
        sleep 1
        left=$((left - 1))
    done
}

installed() { cat "$LIVE/commit"; }

as_courier() { (cd / && sudo -n -u hone-courier "$@"); }

# Under `set -e` a `!` line stops nothing, so what must not be so is asked by this.
not() {
    if "$@"; then
        echo "unexpected: $*" >&2
        return 1
    fi
}

absent() {
    not sudo test -e "$1"
    not sudo test -L "$1"
}

# What `remove` killed, or a helper of macOS's own, may take a moment to be gone.
gone_within() { # seconds, the number of a user
    local left=$1 seen
    while pgrep -U "$2" >/dev/null; do
        # Not `ps -U`, which refuses the number of an account that is gone.
        seen=$(ps -axo uid=,pid=,ppid=,state=,lstart=,command= | awk -v u="$2" '$1 == u' | paste -sd ';' -)
        echo "still running for $2: $seen"
        [ "$left" -gt 0 ] || return 1
        sleep 1
        left=$((left - 1))
    done
}

nothing_left() {
    local name path
    for name in hone-courier hone-film; do
        not dscl . -read "/Users/$name" RecordName >/dev/null 2>&1
        not dscl . -read "/Groups/$name" RecordName >/dev/null 2>&1
    done
    not sudo launchctl print "system/$LABEL" >/dev/null 2>&1
    not sudo launchctl print "system/$LABEL.trial" >/dev/null 2>&1
    not sudo launchctl print "system/$LABEL.follow" >/dev/null 2>&1
    for path in /opt/hone "$SHARED" /usr/local/bin/hone "/Applications/Stop Hone.app" \
        /etc/sudoers.d/hone-courier /var/log/hone-courier "/Library/LaunchDaemons/$LABEL.plist" \
        "/Library/LaunchDaemons/$LABEL.trial.plist" "/Library/LaunchDaemons/$LABEL.follow.plist"; do
        absent "$path"
    done
    # By their numbers: a deleted account has no name left, but its processes would go on.
    local uid
    for uid in $UIDS; do
        gone_within 15 "$uid"
    done
    not pgrep -f /opt/hone
    pmset -g custom | diff - "$TMP/power.before"
    backups | diff - "$TMP/backups.before"
}

backups() { sudo defaults read /Library/Preferences/com.apple.TimeMachine 2>/dev/null || true; }

# Moves the throwaway repository's main to what the work folder has.
publish() { sudo git -C "$BARE" -c safe.directory='*' fetch -q "$WORK" +main:main; }

commit() { git -C "$WORK" -c user.name=ci -c user.email=ci@example.invalid -c commit.gpgsign=false commit -q "$@"; }

ready() {
    echo '127.0.0.1 sharpen.here' | sudo tee -a /etc/hosts >/dev/null
    sudo dscacheutil -flushcache
    sudo mkdir -p /usr/local/bin
    sudo chown root:wheel /usr/local/bin
    sudo chmod 755 /usr/local/bin
    # A sleep time that the set-up has to change and `remove` has to put back.
    sudo pmset -c sleep 10
    pmset -g custom >"$TMP/power.before"
    backups >"$TMP/backups.before"

    mkdir "$WORK"
    git -C "$CHECKOUT" archive HEAD video/places video/vision video/livebarn video/processor \
        video/reviewer video/teach video/tests/test_walls.py video/tests/test_teach_round.py \
        video/tests/tiny_onnx.py video/tests/record_made_up.py \
        lab/src/rounds.ts src/team/coaching/topics.json | tar -x -C "$WORK"
    # What these commits ask by themselves is answered here: the repository, the app, GitHub's list.
    local own=$WORK/video/places/own
    sed -i '' "s|^REPOSITORY=https.*|REPOSITORY=$BARE|" "$own/setup.sh"
    sed -i '' -e "s|^REPOSITORY = \"https.*|REPOSITORY = \"$BARE\"|" \
        -e "s|^HEALTH = \"https.*|HEALTH = \"http://127.0.0.1:$ANSWERS_PORT/health\"|" \
        -e "s|^RUNS = \"https.*|RUNS = \"http://127.0.0.1:$ANSWERS_PORT/runs\"|" \
        -e 's|"--proto", "=https"|"--proto", "=http"|' "$own/follow.py"
    [ "$(diff "$CHECKOUT/video/places/own/follow.py" "$own/follow.py" | grep -c '^>')" = 4 ]
    git -C "$WORK" init -q -b main
    git -C "$WORK" add -A
    commit -m one
    ONE=$(git -C "$WORK" rev-parse HEAD)
    sudo git init -q --bare -b main "$BARE"
    publish
    cp "$own/setup.sh" "$TMP/setup.sh"
    grep -qx "REPOSITORY=$BARE" "$TMP/setup.sh"
    NOTE="macOS $(sw_vers -productVersion), sharpen.here is this machine"
}

look() {
    setup look
    said "account hone-courier is free: yes"
    said "account hone-film is free: yes"
    said "/opt/hone is free: yes"
    nothing_left
    NOTE="$(grep -E '^(macOS|starts after|somebody|Time Machine is|snapshots)' "$SAID" | paste -sd ';' -)"
}

# A virtual Mac has no setting to start again after a power cut, and the set-up stops there. The
# one line that sets it is left out of this job's copy, once the stop has taken all back.
power_cut() {
    if grep -qw autorestart "$TMP/power.before"; then
        NOTE="this machine has the setting: nothing left out"
        return 0
    fi
    refuses "pmset does not say: autorestart." install "$ONE"
    nothing_left
    grep -vx '    power_setting autorestart 1' "$TMP/setup.sh" >"$TMP/setup.virtual"
    [ "$(diff "$TMP/setup.virtual" "$TMP/setup.sh" | grep -c '^>')" = 1 ]
    mv "$TMP/setup.virtual" "$TMP/setup.sh"
    NOTE="the set-up stopped and left nothing; LEFT OUT from here on: starting after a power cut"
}

first_install() {
    setup install "$ONE"
    said "installed $ONE"
    said "No key yet"
    [ "$(installed)" = "$ONE" ]
    not sudo launchctl print "system/$LABEL" >/dev/null 2>&1
    (cd / && sudo -u hone-film test ! -w "$LIVE")
    sudo visudo -c -q
    UIDS="$(id -u hone-courier) $(id -u hone-film)"
    [ "$(pmset -g custom | awk '$1 == "sleep" { print $2; exit }')" = 0 ]
    NOTE="$(grep -E '^(exam|the chip answered|somebody signed in)' "$SAID" | paste -sd ';' -)"
}

second_install() {
    setup install "$ONE"
    said "installed $ONE"
    [ "$(installed)" = "$ONE" ]
}

trial() {
    sudo grep -qx walls_held /var/log/hone-courier/trial.log
    NOTE="run by launchd as hone-courier: walls_held"
}

# The rule names the first word, so sudo itself turns the courier away from any other.
rule_words() {
    local words
    for words in "" sh "stop now" "program"; do
        # shellcheck disable=SC2086 # The words are words.
        not as_courier sudo -n -u hone-film -- "$LIVE/video/places/film" $words 2>"$SAID"
        said "a password is required"
    done
    as_courier sudo -n -u hone-film -- "$LIVE/video/places/film" go
    NOTE="sudo refused no word, another word and a word too many; let go through"
}

# What the courier watches and stops must be the program itself, with no sudo above it. The walls'
# trial checks the first (`_taken_over`); here a program with a child is also paused and ended.
sudo_becomes_the_program() {
    cat >"$TMP/probe.py" <<'PY'
import os, shutil, socket, subprocess, tempfile, time
from pathlib import Path

from places import film, walls

MAIN = """import subprocess, sys, time
subprocess.Popen([sys.executable, "-c", "import time; time.sleep(600)"])
time.sleep(600)
"""


def rows():
    said = subprocess.run(["/bin/ps", "-axo", "pid=,ppid=,uid=,stat=,command="], capture_output=True, text=True, check=True)
    return {int(row.split()[0]): row.split(None, 4) for row in said.stdout.splitlines()}


def of_the_film():
    found = rows()
    return [found[pid] for pid in sorted(film.listed(user)) if pid in found]


def show(when):
    print(when)
    for row in of_the_film():
        print("   pid %s ppid %s uid %s %s %s" % tuple(row))


os.umask(0o022)
user = walls.pwd.getpwnam(film.FILM_USER).pw_uid
package = Path(tempfile.mkdtemp(dir=film.SHARED / "packages"))
package.chmod(0o755)
(package / "video/processor").mkdir(parents=True)
(package / "video/processor/__main__.py").write_text(MAIN)
job = Path(tempfile.mkdtemp(dir=walls.JOBS))
try:
    with socket.socket() as listening:
        listening.bind(("127.0.0.1", 0))
        started = walls.start(package, job, listening)
    watched = started.process.pid
    deadline = time.monotonic() + 30
    while len(of_the_film()) < 2 and time.monotonic() < deadline:
        time.sleep(0.2)
    print("this probe is pid", os.getpid(), "and watches pid", watched)
    show("running")
    about = walls._about(watched)
    assert {about[9], about[11], about[13]} == {user}, "the watched pid is not the film's user's"
    found = rows()
    assert int(found[watched][1]) == os.getpid(), "something stands between the courier and the program"
    assert "sudo" not in found[watched][4], "the watched pid is sudo"
    family = {int(row[0]) for row in of_the_film()}
    assert len(family) >= 2 and watched in family, "the program or its child is missing"
    assert any(int(row[1]) == watched for row in of_the_film()), "no child of the watched pid"
    walls.pause(True)
    show("paused")
    assert {int(row[0]) for row in of_the_film()} >= family, "a process went away on a pause"
    assert all(row[3].startswith("T") for row in of_the_film()), "a process was not stopped"
    walls.pause(False)
    time.sleep(1)
    show("going on")
    assert not any(row[3].startswith("T") for row in of_the_film()), "a process stayed stopped"
    assert walls.sweep(), "not ended"
    started.process.wait(timeout=10)
    assert not of_the_film(), "a process is left"
    print("ended")
finally:
    walls.sweep()
    shutil.rmtree(job, ignore_errors=True)
    shutil.rmtree(package, ignore_errors=True)
PY
    # shellcheck disable=SC2024 # The script is read by the runner's own user.
    (cd "$LIVE/video" && sudo -n -u hone-courier env HONE_YOLOX_PATH="$LIVE/weights/yolox.onnx" \
        PYTHONDONTWRITEBYTECODE=1 "$LIVE/python/bin/python3" - <"$TMP/probe.py") >"$SAID" 2>&1
    echo "::group::the program under the courier"
    cat "$SAID"
    echo "::endgroup::"
    said ended
    NOTE="watched pid is the program, the film's user's; no sudo between; pause, go on and end reached it and its child"
}

key() {
    setup key
    grep -qxE '[0-9a-f]{64}' "$SAID"
    setup key use
    said "the new key is in use"
    runs_within 30
    sleep 10
    running
    NOTE="courier running; its log: $(sudo tail -n 3 /var/log/hone-courier/courier.log | paste -sd ' ' -)"
}

update() {
    commit --allow-empty -m two
    TWO=$(git -C "$WORK" rev-parse HEAD)
    publish
    setup update "$TWO"
    said "updated to $TWO"
    [ "$(installed)" = "$TWO" ]
    runs_within 30
}

broken_update() {
    # The trial names a wall that did not hold, as `walls.py` does for a real one.
    sed -i '' 's/^    wrong: list\[str\] = \[\]$/    wrong: list[str] = ["broken"]/' "$WORK/video/places/walls.py"
    grep -q '\["broken"\]' "$WORK/video/places/walls.py"
    commit -am bad
    BAD=$(git -C "$WORK" rev-parse HEAD)
    publish
    refuses "The walls did not hold around this code." update "$BAD"
    [ "$(installed)" = "$TWO" ]
    runs_within 30
    NOTE="stayed on the good commit, courier running"
}

mistyped_update() {
    local before
    before=$(pgrep -u hone-courier | head -n 1)
    refuses "The commit is not on main." update 0000000000000000000000000000000000000000
    [ "$(installed)" = "$TWO" ]
    [ "$(pgrep -u hone-courier | head -n 1)" = "$before" ]
    NOTE="courier not restarted"
}

word() { cat /opt/hone/kept/stop-here/word; }

stop_and_go() {
    hone stop
    [ "$(word)" = none ]
    hone games
    [ "$(word)" = games ]
    hone go
    [ "$(word)" = all ]
    "/Applications/Stop Hone.app/Contents/MacOS/stop"
    [ "$(word)" = none ]
    hone go
    [ "$(word)" = all ]
    running
}

game_being_read() {
    local reader left=40
    sudo launchctl bootout "system/$LABEL"
    # The program only: macOS keeps helpers of its own running for a user that has run.
    while pgrep -f places.courier >/dev/null; do
        [ "$left" -gt 0 ]
        sleep 1
        left=$((left - 1))
    done
    as_courier mkdir "$SHARED/jobs/one"
    (cd / && exec sudo -n -u hone-courier lockf -k "$SHARED/locks/game" sleep 45) &
    reader=$!
    sleep 3
    READING=1
    refuses "A game is being read" update "$TWO"
    READING=
    [ "$(installed)" = "$TWO" ]
    wait "$reader"
    as_courier rmdir "$SHARED/jobs/one"
    NOTE="update refused, nothing changed; other processes of the courier then: $(ps -o comm= -U hone-courier | sed 's|.*/||' | paste -sd ' ' -)"
}

# Owners, modes and contents. Not the times: the set-up writes its own rule anew before it gets there.
rules() { sudo sh -c 'cd /etc/sudoers.d && stat -f "%N %u %g %Sp" . ./* && cat ./*'; }

folder_as_link() {
    local before
    before=$(rules)
    as_courier rm -rf "$SHARED/packages"
    as_courier ln -s /etc/sudoers.d "$SHARED/packages"
    refuses "packages is a link" install "$TWO"
    [ "$(rules)" = "$before" ]
    as_courier rm "$SHARED/packages"
    setup install "$TWO"
    said "installed $TWO"
    runs_within 30
    NOTE="refused, /etc/sudoers.d untouched; installs again without the link"
}

# The updater's own tests. They make keys and repositories of their own, and nothing of this machine.
updater_tests() {
    (cd "$CHECKOUT/video" && PYTHONDONTWRITEBYTECODE=1 \
        "$LIVE/python/bin/python3" -m unittest -v tests.test_follow) >"$SAID" 2>&1 || {
        cat "$SAID"
        return 1
    }
    not grep -E "skipped" "$SAID"
    NOTE="$(grep -E '^(Ran |OK)' "$SAID" | paste -sd ' ' -)"
}

# The tests that need a whole ffmpeg and the film program's packages, with what the set-up fetched.
walls_tests() {
    git -C "$WORK" checkout -q "$TWO"
    # The runner's own programs are hurried (nice -10) and the film program only adds to what it
    # inherits, so the tests start at the daemon's ordinary priority.
    (cd "$WORK/video" && PATH="$LIVE/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 \
        nice -n "$((0 - $(ps -o nice= -p $$)))" "$LIVE/python/bin/python3" -m unittest -v tests.test_walls) >"$SAID" 2>&1 || {
        cat "$SAID"
        return 1
    }
    echo "::group::test_walls"
    cat "$SAID"
    echo "::endgroup::"
    said "test_every_wall_holds_and_the_program_works"
    not grep -E "Needs the film program's Python packages" "$SAID"
    NOTE="$(grep -E '^(Ran |OK)' "$SAID" | paste -sd ' ' -)"
    # A round of each part of teaching, with what the set-up installed for it.
    (cd "$WORK/video" && PYTHONPATH="$LIVE/teaching" PYTHONDONTWRITEBYTECODE=1 \
        "$LIVE/python/bin/python3" -m unittest -v tests.test_teach_round) >"$SAID" 2>&1 || {
        cat "$SAID"
        return 1
    }
    cat "$SAID"
    not grep -E "skipped" "$SAID"
}

remove() {
    setup remove
    said "left: nothing"
}

# Cut once the programs' folder has begun to go; the record has to be there for the next run.
cut_remove() {
    local run
    cat >"$TMP/cut.sh" <<'CUT'
left=60000
while [ -e /opt/hone/live/commit ]; do
    [ "$left" -gt 0 ] || exit 1
    left=$((left - 1))
    sleep 0.005
done
pkill -9 -f '[s]etup.sh remove'
pkill -9 -f '[/]opt/hone'
true
CUT
    sudo sh "$TMP/cut.sh" &
    local watch=$!
    (cd / && exec sudo sh "$TMP/setup.sh" remove) </dev/null >"$SAID" 2>&1 &
    run=$!
    wait "$watch"
    not wait "$run"
    not said "left: nothing"
    sudo test -f /opt/hone/record
    echo "left by the cut: $(sudo ls /opt/hone | paste -sd ' ' -)"
    remove
    nothing_left
    NOTE="the record was still there; the second run left nothing"
}

# One file that root cannot delete: `remove` names it, keeps its record, and ends when it can.
refused_deletion() {
    sudo chflags schg /usr/local/bin/hone
    refuses "left: word" remove
    sudo test -f /opt/hone/record
    sudo chflags noschg /usr/local/bin/hone
    remove
    nothing_left
    NOTE="said 'left: word', then removed all"
}

# Asked without a signal: while sudo reads its rules it is root's alone, and a signal is refused.
still_runs() { ps -p "$1" >/dev/null; }

# What a power cut leaves: every process of the set-up and of what it started gone at once.
power_lost() { # the set-up's word
    sudo pkill -9 -f "[s]etup.sh $1" || true
    sudo pkill -9 -f '[/]opt/hone' || true
    sudo launchctl bootout "system/$LABEL.trial" 2>/dev/null || true
}

# Cut as soon as the new code is in place and before its trial; then the machine starts again.
cut_after_swap() {
    local run left=900 pid
    git -C "$WORK" checkout -q main
    git -C "$WORK" checkout -q "$TWO" -- video
    commit --allow-empty -m three
    THREE=$(git -C "$WORK" rev-parse HEAD)
    publish
    (cd / && exec sudo sh "$TMP/setup.sh" update "$THREE") </dev/null >"$SAID" 2>&1 &
    run=$!
    until [ "$(installed 2>/dev/null)" = "$THREE" ]; do
        still_runs "$run"
        [ "$left" -gt 0 ]
        sleep 0.2
        left=$((left - 1))
    done
    power_lost update
    not wait "$run"
    not said "updated to $THREE"
    sudo grep -qx "untried:$THREE" /opt/hone/record
    # As at the next start of the machine: launchd loads the daemon that is there.
    sudo launchctl bootout "system/$LABEL" 2>/dev/null || true
    sudo launchctl bootstrap system "/Library/LaunchDaemons/$LABEL.plist"
    runs_within 30
    sleep 10
    pid=$(sudo launchctl print "system/$LABEL" | awk '$1 == "pid" { print $3; exit }')
    [[ $(ps -o command= -p "$pid") == "sleep "* ]]
    not pgrep -f places.courier
    sudo grep -q 'This code has not passed its trial' /var/log/hone-courier/courier.log
    echo "the daemon on the untried code: $(ps -o user=,command= -p "$pid")"
    setup update "$THREE"
    said "what was there before is back"
    said "updated to $THREE"
    [ "$(installed)" = "$THREE" ]
    not sudo grep -qE '^(untried|old):' /opt/hone/record
    runs_within 30
    sleep 5
    pgrep -f places.courier >/dev/null
    NOTE="the daemon started nothing; update again put the old code back, then updated"
}

# A release as the repository makes them: signed commits of a branch, joined to main by a merge that
# nobody signed. The app then names it, and GitHub's list says that its checks have passed.
release() { # what the branch does, the commit's further words
    local change=$1
    shift
    git -C "$WORK" checkout -q -b change
    "$change"
    git -C "$WORK" -c user.name=ci -c user.email=ci@example.invalid -c gpg.format=ssh \
        -c user.signingkey="$TMP/ours" commit -S -qam "$change" "$@"
    git -C "$WORK" checkout -q main
    git -C "$WORK" -c user.name=ci -c user.email=ci@example.invalid -c commit.gpgsign=false \
        merge -q --no-ff -m "Merge $change" change
    git -C "$WORK" branch -q -d change
    RELEASE=$(git -C "$WORK" rev-parse HEAD)
    publish
    echo "{\"commit\":\"$RELEASE\"}" >"$ANSWERS/health"
    cat >"$ANSWERS/runs" <<JSON
{"workflow_runs":[{"path":".github/workflows/deploy.yml","event":"push","head_branch":"main",
"head_sha":"$RELEASE","status":"completed","conclusion":"success"}]}
JSON
}

newer_program() { echo "# newer" >>"$WORK/video/places/settings.py"; }

# The updater of this release says so in its log: the next one has to be installed by it.
newer_updater() {
    sed -i '' 's|^    print(time.strftime(\(.*\)), text, flush=True)$|    print(time.strftime(\1), "newer:", text, flush=True)|' \
        "$WORK/video/places/own/follow.py"
    grep -q '"newer:"' "$WORK/video/places/own/follow.py"
}

follow_word() { awk '{ print $1, $2 }' /opt/hone/kept/follow/said 2>/dev/null; }

# Starts the updater now instead of in ten minutes, as if the last try were an hour old.
follows_to() { # the word and the commit
    local left=600
    if [ -f /opt/hone/kept/follow/said ]; then
        sudo sed -i '' -E 's/^([a-z]+ [0-9a-f]{40}) [0-9]+ /\1 1 /' /opt/hone/kept/follow/said
    fi
    until [ "$(follow_word)" = "$1" ] &&
        ! grep -q 'state = running' <<<"$(sudo launchctl print "system/$LABEL.follow")"; do
        [ "$left" -gt 0 ] || {
            echo "the updater says: $(follow_word)" >&2
            return 1
        }
        [ $((left % 60)) != 0 ] || sudo launchctl kickstart "system/$LABEL.follow"
        sleep 1
        left=$((left - 1))
    done
}

# Twice: the second release is installed by the updater that the first one brought.
following() {
    local first
    ssh-keygen -q -t ed25519 -N '' -C ours -f "$TMP/ours"
    ssh-keygen -q -t ed25519 -N '' -C other -f "$TMP/other"
    mkdir "$ANSWERS"
    (cd "$ANSWERS" && exec python3 -m http.server --bind 127.0.0.1 "$ANSWERS_PORT") >/dev/null 2>&1 &
    ANSWERING=$!
    release newer_program
    first=$RELEASE
    setup update "$first"
    refuses "not by this key" follow on "$TMP/other.pub"
    setup follow on "$TMP/ours.pub"
    said "$(ssh-keygen -l -f "$TMP/ours.pub" | awk '{ print $2 }')"
    setup look
    said "it follows the releases: yes"

    release newer_updater
    follows_to "updated $RELEASE"
    [ "$(installed)" = "$RELEASE" ]
    runs_within 30
    not sudo grep -q 'newer: updated' /var/log/hone-courier/follow.log

    release newer_program
    follows_to "updated $RELEASE"
    [ "$(installed)" = "$RELEASE" ]
    runs_within 30
    sudo grep -q "newer: updated: $RELEASE" /var/log/hone-courier/follow.log

    # One that nobody signed is left alone.
    first=$RELEASE
    release newer_program --no-gpg-sign
    follows_to "foreign $(git -C "$WORK" rev-parse "$RELEASE^2")"
    [ "$(installed)" = "$first" ]
    kill "$ANSWERING"
    ANSWERING=
    NOTE="two releases installed by itself, the second by the updater of the first; one without a signature refused"
}

# Killed with no chance to take anything back, while the trial's daemon is loaded.
cut_run() {
    local run left=600
    (cd / && exec sudo sh "$TMP/setup.sh" install "$THREE") </dev/null >"$SAID" 2>&1 &
    run=$!
    until sudo test -e "/opt/hone/new/$LABEL.trial.plist"; do
        still_runs "$run"
        [ "$left" -gt 0 ]
        sleep 1
        left=$((left - 1))
    done
    sudo pkill -9 -f "sh $TMP/setup.sh install"
    not wait "$run"
    not said "installed $THREE"
    setup install "$THREE"
    said "installed $THREE"
    not sudo launchctl print "system/$LABEL.trial" >/dev/null 2>&1
    UIDS="$UIDS $(id -u hone-courier) $(id -u hone-film)"
    NOTE="the second run finished it"
}

# What the job itself put on the machine goes too.
gone() {
    nothing_left
    sudo sed -i '' '/^127\.0\.0\.1 sharpen\.here$/d' /etc/hosts
    not grep -q 'sharpen\.here' /etc/hosts
    sudo rm -rf "$BARE"
    absent "$BARE"
    NOTE="accounts, groups, processes, both daemons, files, sudo rule, logs, power and Time Machine settings as before; the job's hosts line and repository gone"
}

step "a machine ready, and a repository of its own" ready
step "look" look
step "starting after a power cut" power_cut
step "install" first_install
step "trial" trial
step "the sudo rule's words" rule_words
step "sudo becomes the program" sudo_becomes_the_program
step "install again" second_install
step "key" key
step "update" update
step "broken update" broken_update
step "mistyped update" mistyped_update
step "stop and go" stop_and_go
step "a game being read" game_being_read
step "a folder turned into a link" folder_as_link
step "the walls' tests" walls_tests
step "the updater's tests" updater_tests
step "a run cut after the swap" cut_after_swap
step "following the releases" following
step "a refused deletion" refused_deletion
step "a run cut in the middle, begun again" cut_run
step "remove, cut in the middle and begun again" cut_remove
step "nothing is left" gone
