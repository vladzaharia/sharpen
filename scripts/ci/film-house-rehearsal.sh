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
NOTE=
STEP=start
UIDS=

report() {
    status=$?
    set +e
    [ "$status" = 0 ] && return
    echo "FAILED at: $STEP"
    echo "::group::What was said last"
    cat "$SAID"
    for log in trial courier; do
        echo "--- $log.log"
        sudo cat "/var/log/hone-courier/$log.log"
    done
    echo "--- diag"
    sudo cat /tmp/walls-diag
    echo "::endgroup::"
}
trap report EXIT

step() { # name, function
    STEP=$1
    NOTE=
    : >"$SAID"
    "$2"
    echo "ok: $STEP${NOTE:+ ($NOTE)}"
}

# Runs the set-up as a person does, with sudo from the everyday account. All it says is shown.
setup() {
    local status=0
    (cd / && sudo sh "$TMP/setup.sh" "$@") </dev/null >"$SAID" 2>&1 || status=$?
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

nothing_left() {
    local name path
    for name in hone-courier hone-film; do
        not dscl . -read "/Users/$name" RecordName >/dev/null 2>&1
        not dscl . -read "/Groups/$name" RecordName >/dev/null 2>&1
    done
    not sudo launchctl print "system/$LABEL" >/dev/null 2>&1
    not sudo launchctl print "system/$LABEL.trial" >/dev/null 2>&1
    for path in /opt/hone "$SHARED" /usr/local/bin/hone "/Applications/Stop Hone.app" \
        /etc/sudoers.d/hone-courier /var/log/hone-courier "/Library/LaunchDaemons/$LABEL.plist" \
        "/Library/LaunchDaemons/$LABEL.trial.plist"; do
        absent "$path"
    done
    # By their numbers: a deleted account has no name left, but its processes would go on.
    local uid
    for uid in $UIDS; do
        not pgrep -U "$uid"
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
        video/reviewer video/tests/test_walls.py src/team/coaching/topics.json | tar -x -C "$WORK"
    git -C "$WORK" init -q -b main
    git -C "$WORK" add -A
    sed -i '' 's/        wrong = \["trial"\]$/&\n        __import__("traceback").print_exc(file=open("\/tmp\/walls-diag", "a"))/' "$WORK/video/places/walls.py"
    grep -n walls-diag "$WORK/video/places/walls.py"
    python3 - "$WORK/video/places/walls.py" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
line = '            raise RuntimeError("not_taken_over")\n'
look = "/bin/ps -axo pid,ppid,uid,ruid,command | grep -E 'hone|sudo' >>/tmp/walls-diag; /usr/bin/sudo -V | head -1 >>/tmp/walls-diag; echo waited for %d >>/tmp/walls-diag"
assert line in text
open(path, "w").write(text.replace(line, f'            __import__("os").system({look!r} % process.pid)\n' + line))
PY
    python3 -m py_compile "$WORK/video/places/walls.py"
    rm -rf "$WORK/video/places/__pycache__"
    git -C "$WORK" add -A
    commit -m one
    ONE=$(git -C "$WORK" rev-parse HEAD)
    sudo git init -q --bare -b main "$BARE"
    publish
    sed "s|^REPOSITORY=https.*|REPOSITORY=$BARE|" "$CHECKOUT/video/places/own/setup.sh" >"$TMP/setup.sh"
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
    if ! setup install "$ONE"; then
        # A virtual Mac may have no neural engine. Only that one check of the trial is left out,
        # and only in this job's repository; the failed install must have taken all back first.
        grep -qx 'walls_failed chip' "$SAID"
        nothing_left
        grep -v '^        ("chip", _chip),$' "$WORK/video/places/trial.py" >"$TMP/trial.py"
        [ "$(diff "$TMP/trial.py" "$WORK/video/places/trial.py" | grep -c '^>')" = 1 ]
        cp "$TMP/trial.py" "$WORK/video/places/trial.py"
        commit -am "one, without the chip check"
        ONE=$(git -C "$WORK" rev-parse HEAD)
        publish
        echo "left out: the chip check, this virtual Mac has no neural engine (the failed install left nothing)"
        setup install "$ONE"
    fi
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
    sed -i '' 's/return 0 if held else 1$/return 1/' "$WORK/video/places/own/first_trial.py"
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
    while pgrep -u hone-courier >/dev/null; do
        [ "$left" -gt 0 ]
        sleep 1
        left=$((left - 1))
    done
    as_courier mkdir "$SHARED/jobs/one"
    (cd / && exec sudo -n -u hone-courier lockf -k "$SHARED/locks/game" sleep 45) &
    reader=$!
    sleep 3
    refuses "A game is being read" update "$TWO"
    [ "$(installed)" = "$TWO" ]
    wait "$reader"
    as_courier rmdir "$SHARED/jobs/one"
    NOTE="update refused, nothing changed"
}

folder_as_link() {
    local before
    before=$(sudo ls -laT /etc/sudoers.d)
    as_courier rm -rf "$SHARED/packages"
    as_courier ln -s /etc/sudoers.d "$SHARED/packages"
    refuses "packages is a link" install "$TWO"
    [ "$(sudo ls -laT /etc/sudoers.d)" = "$before" ]
    as_courier rm "$SHARED/packages"
    setup install "$TWO"
    said "installed $TWO"
    runs_within 30
    NOTE="refused, /etc/sudoers.d untouched; installs again without the link"
}

# The tests that need a whole ffmpeg and the film program's packages, with what the set-up fetched.
walls_tests() {
    git -C "$WORK" checkout -q "$TWO"
    (cd "$WORK/video" && PATH="$LIVE/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 \
        "$LIVE/python/bin/python3" -m unittest -v tests.test_walls) >"$SAID" 2>&1
    echo "::group::test_walls"
    cat "$SAID"
    echo "::endgroup::"
    said "test_every_wall_holds_and_the_program_works"
    not grep -E "Needs the film program's Python packages" "$SAID"
    NOTE="$(grep -E '^(Ran |OK)' "$SAID" | paste -sd ' ' -)"
}

remove() {
    setup remove
    said "left: nothing"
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

# Killed with no chance to take anything back, while the trial's daemon is loaded.
cut_run() {
    local run left=600
    (cd / && exec sudo sh "$TMP/setup.sh" install "$TWO") </dev/null >"$SAID" 2>&1 &
    run=$!
    until sudo test -e "/Library/LaunchDaemons/$LABEL.trial.plist"; do
        kill -0 "$run"
        [ "$left" -gt 0 ]
        sleep 1
        left=$((left - 1))
    done
    sudo pkill -9 -f "sh $TMP/setup.sh install"
    not wait "$run"
    not said "installed $TWO"
    setup install "$TWO"
    said "installed $TWO"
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
step "install again" second_install
step "key" key
step "update" update
step "broken update" broken_update
step "mistyped update" mistyped_update
step "stop and go" stop_and_go
step "a game being read" game_being_read
step "a folder turned into a link" folder_as_link
step "the walls' tests" walls_tests
step "a refused deletion" refused_deletion
step "a run cut in the middle, begun again" cut_run
step "remove" remove
step "nothing is left" gone
