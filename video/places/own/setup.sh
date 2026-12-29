#!/bin/sh
# Sets up, renews and removes the courier on a machine of our own. `look` changes nothing.
# It may be fed to `sh -s look` over a connection, so nothing runs before the last line is read.
set -u

LABEL=here.sharpen.hone-courier
PORT=8787
FILM_ACCOUNT=hone-film
COURIER_ACCOUNT=hone-courier
PROGRAMS=/opt/hone
SHARED=/Users/Shared/hone-courier
WORD=/usr/local/bin/hone
FOLLOW_LABEL=$LABEL.follow
FOLLOW_PLIST=/Library/LaunchDaemons/$FOLLOW_LABEL.plist

# Tests give a made-up root and stand-ins on PATH. Root never takes either.
ROOT=${HONE_ROOT:-}
REPOSITORY=https://github.com/vladzaharia/sharpen.git
BRANCH=main
if [ -n "$ROOT" ]; then
    REPOSITORY=${HONE_REPO:-$REPOSITORY}
    BRANCH=${HONE_BRANCH:-$BRANCH}
    if [ "$(/usr/bin/id -u)" = 0 ]; then
        echo "A made-up root is refused for root." >&2
        exit 1
    fi
else
    PATH=/usr/bin:/bin:/usr/sbin:/sbin
fi
export PATH
export LC_ALL=C

# Our two accounts may not read the folder somebody happens to start this in.
cd /

say() { printf '%s: %s\n' "$1" "$2"; }

gigabytes() { awk -v bytes="$1" 'BEGIN { printf "%.0f GB", bytes / 1000000000 }'; }

# $1 is one setting of `pmset -g custom`; the first section is the one of a machine on a cord.
power() { pmset -g custom 2>/dev/null | awk -v name="$1" '$1 == name { print $2; exit }'; }

taken() { [ -e "$ROOT$1" ] || [ -L "$ROOT$1" ]; }

free_path() { if taken "$1"; then say "$2 is free" no; else say "$2 is free" yes; fi; }

free_account() {
    if dscl . -read "/Users/$1" RecordName >/dev/null 2>&1 ||
        dscl . -read "/Groups/$1" RecordName >/dev/null 2>&1; then
        say "account $1 is free" no
    else
        say "account $1 is free" yes
    fi
}

look_power() {
    case $(fdesetup status 2>/dev/null) in
    *"is On"*) say "FileVault" yes ;;
    *"is Off"*) say "FileVault" no ;;
    *) say "FileVault" "cannot tell" ;;
    esac
    minutes=$(power sleep)
    say "minutes until it sleeps (0 is never)" "${minutes:-cannot tell}"
    case $(power autorestart) in
    1) say "starts after a power cut" yes ;;
    0) say "starts after a power cut" no ;;
    *) say "starts after a power cut" "cannot tell" ;;
    esac
    case $(stat -f %Su "$ROOT/dev/console" 2>/dev/null) in
    '') say "somebody signed in at the screen" "cannot tell" ;;
    root) say "somebody signed in at the screen" no ;;
    *) say "somebody signed in at the screen" yes ;;
    esac
}

# yes, no or nothing when it cannot be told.
time_machine() {
    on=$(defaults read "$ROOT/Library/Preferences/com.apple.TimeMachine" AutoBackup 2>/dev/null)
    case $on in
    1) echo yes ;;
    0) echo no ;;
    *)
        case $(tmutil destinationinfo 2>&1) in
        *"No destinations configured"*) echo no ;;
        esac
        ;;
    esac
}

look_copies() {
    on=$(time_machine)
    say "Time Machine is on" "${on:-cannot tell}"

    count=
    if listed=$(diskutil apfs listSnapshots "$ROOT/System/Volumes/Data" 2>/dev/null); then
        count=$(printf '%s\n' "$listed" | grep -c 'Name:')
    fi
    say "snapshots of the disk" "${count:-cannot tell}"
    oldest=$(tmutil listlocalsnapshotdates "$ROOT/System/Volumes/Data" 2>/dev/null |
        grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}$' | sort | head -n 1)
    then=
    [ -z "$oldest" ] || then=$(date -j -f %Y-%m-%d-%H%M%S "$oldest" +%s 2>/dev/null)
    if [ -n "$then" ]; then
        say "hours since the oldest snapshot" $((($(date +%s) - then) / 3600))
    elif [ "$count" = 0 ]; then
        say "hours since the oldest snapshot" 0
    else
        say "hours since the oldest snapshot" "cannot tell"
    fi

    if said=$(tmutil latestbackup 2>&1); then
        say "full disk access over this connection" yes
    else
        case $said in
        *"Full Disk Access"*) say "full disk access over this connection" no ;;
        *) say "full disk access over this connection" "cannot tell" ;;
        esac
    fi
}

# The first version number a program prints, or "no" when there is none. The system's git and
# Python are only stubs without the developer tools, and a stub asks a question at the screen.
version() {
    for program in "$@"; do
        [ -x "$ROOT$program" ] || continue
        case $program in
        /usr/bin/*) xcode-select -p >/dev/null 2>&1 || continue ;;
        esac
        option=--version
        case $program in *ffmpeg) option=-version ;; esac
        number=$("$ROOT$program" "$option" 2>/dev/null </dev/null |
            awk 'NR == 1 { for (i = 1; i <= NF; i++) if ($i ~ /^n?[0-9]+\./) { print $i; exit } }')
        echo "${number:-cannot tell}"
        return
    done
    echo no
}

look_machine() {
    free=$(df -k "$ROOT/System/Volumes/Data" 2>/dev/null | awk 'NR == 2 { print $4 }')
    if [ -n "$free" ]; then
        say "free disk" "$(gigabytes $((free * 1024)))"
    else
        say "free disk" "cannot tell"
    fi
    number=$(sysctl -n hw.ncpu 2>/dev/null)
    say "processors" "${number:-cannot tell}"
    bytes=$(sysctl -n hw.memsize 2>/dev/null)
    if [ -n "$bytes" ]; then
        say "memory" "$(awk -v b="$bytes" 'BEGIN { printf "%.0f GiB", b / 1073741824 }')"
    else
        say "memory" "cannot tell"
    fi
    number=$(sw_vers -productVersion 2>/dev/null)
    say "macOS" "${number:-cannot tell}"
    say "git" "$(version /usr/bin/git)"
    say "Python" "$(version /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3)"
    say "ffmpeg" "$(version /opt/homebrew/bin/ffmpeg /usr/local/bin/ffmpeg)"
}

look_places() {
    free_account "$COURIER_ACCOUNT"
    free_account "$FILM_ACCOUNT"
    free_path "$PROGRAMS" "$PROGRAMS"
    free_path "$SHARED" "$SHARED"
    free_path "$WORD" "$WORD"
    if taken "/Library/LaunchDaemons/$LABEL.plist" ||
        launchctl print "system/$LABEL" >/dev/null 2>&1; then
        say "the daemon's name is free" no
    else
        say "the daemon's name is free" yes
    fi
    case $(launchctl print "system/$LABEL" 2>/dev/null) in
    *"state = running"*) say "the courier runs" yes ;;
    *) say "the courier runs" no ;;
    esac
    if taken "$FOLLOW_PLIST"; then say "it follows the releases" yes; else say "it follows the releases" no; fi
    if listed=$(netstat -an -p tcp 2>/dev/null); then
        if printf '%s\n' "$listed" |
            awk -v port="[.:]$PORT\$" '$NF == "LISTEN" && $4 ~ port { found = 1 } END { exit !found }'; then
            say "port $PORT is free here" no
        else
            say "port $PORT is free here" yes
        fi
    else
        say "port $PORT is free here" "cannot tell"
    fi
}

look() {
    look_power
    look_copies
    look_machine
    look_places
}

# --- What follows changes the machine. Each thing made is first written down in a file of root's,
# so that `remove`, a failure and a second run know what is ours.

TRIAL_LABEL=$LABEL.trial
HERE_PROGRAMS=$ROOT$PROGRAMS
RECORD=$HERE_PROGRAMS/record
NEW=$HERE_PROGRAMS/new
# All that one commit brought. It is changed by one rename, so it is always whole.
LIVE=$HERE_PROGRAMS/live
# Root's own that outlives a commit: the list of what is installed, and the stop words.
OWN=$PROGRAMS/kept
HOME_DIR=$SHARED/home
KEPT=$HOME_DIR/.hone-courier
LOGS=/var/log/hone-courier
SUDOERS=/etc/sudoers.d/hone-courier
PLIST=/Library/LaunchDaemons/$LABEL.plist
# Not among the daemons of the machine: a trial that was cut off does not start again at boot.
TRIAL_PLIST=$PROGRAMS/new/$TRIAL_LABEL.plist
STOP_APP="/Applications/Stop Hone.app"
TRIAL_SECONDS=900
STOP_SECONDS=90
# What installs each new release by itself (`follow.py`), with the key it believes. Like all of
# `kept` it outlives a commit; its programs change as the last step of an update.
FOLLOW=$OWN/follow
# As long as an update of its own needs to put the old code back.
FOLLOW_SECONDS=900
# Locked while an update waits for the machine to rest or runs: the courier then takes nothing new.
UPDATING=$OWN/updating
ASK_SECONDS=5
AS_SECONDS=60
GIT_SECONDS=1800
# A first install brings 262 MB in one go: enough for a line of 1.2 Mbit a second.
PIP_SECONDS=1800
# Each start of an ffmpeg: one second of drawn film, and the first look macOS takes at a new program.
EXAM_SECONDS=60
# The new updater waits up to 35 minutes for the old one's repository, and may fetch for 30.
TRY_SECONDS=5400
FILE_BLOCKS=4000000 # Of 512 bytes: no file that is fetched grows past 2 GB.
STOPPED=
ALONE=
FOLLOWED=
# How an update ends when the fault is the new code's: the walls, or another check of it.
WALLS=110
CHECKS=111
FAULT=
RUN=

die() {
    echo "$*" >&2
    exit 1
}

fault() { # how it ends, what is said
    FAULT=$1
    shift
    die "$*"
}

has() { grep -qxF -- "$1" "$RECORD" 2>/dev/null; }

note() {
    has "$1" && return 0
    echo "$1" >>"$RECORD"
    sync
    RUN="$1 $RUN"
}

forget() {
    [ -f "$RECORD" ] || return 0
    awk -v line="$1" '$0 != line' "$RECORD" >"$RECORD.new" || return 1
    mv -f "$RECORD.new" "$RECORD" || return 1
    sync
}

# Ends a program that takes longer than so many seconds, with all it started: what lives on would
# keep the pipe open that its answer is read from. A signal to this set-up ends them too. The program
# has the same alarm a second later: killed hard, nobody else is left to end it, and it holds the lock.
within() {
    perl -e '
        my $seconds = shift;
        my $child = fork // exit 126;
        if (!$child) { setpgrp; alarm $seconds + 1; exec @ARGV or exit 126 }
        setpgrp $child, $child;
        my $end = sub { kill "KILL", -$child; waitpid $child, 0; exit 124 };
        $SIG{$_} = $end for qw(ALRM TERM INT HUP);
        alarm $seconds;
        waitpid $child, 0;
        exit($? & 127 ? 128 + ($? & 127) : $? >> 8)' "$@"
}

# One set-up at a time. The lock falls with the run that holds it and all it started, however they end.
alone() { # seconds it waits for the other
    [ -z "$ALONE" ] || return 0
    [ -f "$HERE_PROGRAMS/lock" ] || (umask 077 && : >>"$HERE_PROGRAMS/lock")
    exec 9>>"$HERE_PROGRAMS/lock"
    lockf -s -t "${1:-0}" 9 || die "Another set-up is under way: nothing changed."
    ALONE=1
}

# Returns once it has ended: it cannot be started again before that.
stop_daemon() { # label, seconds
    launchctl bootout "system/$1" >/dev/null 2>&1 || true
    waited=0
    while launchctl print "system/$1" >/dev/null 2>&1; do
        [ "$waited" -lt "${2:-$STOP_SECONDS}" ] || return 1
        sleep 1
        waited=$((waited + 1))
    done
}

# Whether all that still runs as an account are helpers macOS starts for any account. It starts
# them anew for as long as it likes, however often they are ended. A helper is known by the file
# that runs, not by the name a process gives itself.
only_macos() { # account
    found=$(pgrep -u "$1" 2>/dev/null) || return 1
    [ -n "$found" ] || return 1
    for pid in $found; do
        case $(lsof -a -p "$pid" -d txt -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1) in
        /usr/libexec/lsd | /usr/libexec/secinitd | /usr/libexec/trustd) ;;
        /usr/sbin/cfprefsd | /usr/sbin/distnoted) ;;
        /System/Library/Frameworks/CoreServices.framework/*/csnameddatad) ;;
        *) return 1 ;;
        esac
    done
}

# Every process of our two accounts, so that nothing of theirs changes a folder under root.
end_ours() {
    for name in "$COURIER_ACCOUNT" "$FILM_ACCOUNT"; do
        has "user:$name" || continue
        waited=0
        while pgrep -u "$name" >/dev/null 2>&1; do
            if [ "$waited" -ge "$STOP_SECONDS" ]; then
                echo "Still running as $name: $(ps -o pid=,command= -U "$name" 2>/dev/null | paste -sd ';' -)" >&2
                return 1
            fi
            pkill -9 -u "$name" >/dev/null 2>&1 || true
            sleep 1
            ! only_macos "$name" || break
            waited=$((waited + 1))
        done
    done
}

# Neither account has a table of cron's. One that is there would start programs outside of all this.
end_cron() {
    for name in "$COURIER_ACCOUNT" "$FILM_ACCOUNT"; do
        if has "user:$name" && crontab -u "$name" -l >/dev/null 2>&1; then
            crontab -u "$name" -r </dev/null || return 1
        fi
    done
}

stop_ours() {
    STOPPED=1
    stop_daemon "$LABEL" || die "The courier does not end."
    stop_daemon "$TRIAL_LABEL" || die "The trial does not end."
    end_cron || die "A table of cron's could not be taken away."
    end_ours || die "Processes of ours do not end."
}

# A question to a file of the courier's, asked as the courier. Whoever has taken it over may have
# laid down there what never answers. 0 and 1 are answers, all else is none.
courier_says() { within "$ASK_SECONDS" sudo -n -u "$COURIER_ACCOUNT" -- "$@" 2>/dev/null; }

# All that is done in the courier's folders. Whoever has taken it over can lay down a pipe there that
# is never read: nothing of root's may wait for that.
courier_does() { within "$AS_SECONDS" sudo -n -u "$COURIER_ACCOUNT" -- "$@"; }

# The courier holds the lock `game` while it reads one, and also while a stop word is set.
game_under_way() {
    lock=$ROOT$SHARED/locks/game
    has "user:$COURIER_ACCOUNT" && [ -f "$lock" ] && [ ! -L "$lock" ] || return 1
    ! courier_says lockf -s -t 0 -k "$lock" true || return 1
    words=
    for word in "$ROOT$OWN/stop-here/word" "$ROOT$OWN/stop-app/word"; do
        words="$words $(courier_says head -c 100 "$word")" || [ $? = 1 ] || return 0
    done
    # `none` ends a game: what still lies in `jobs` then is left over.
    case "$words " in *" none "*) return 1 ;; esac
    jobs=$(courier_says ls -A "$ROOT$SHARED/jobs") || [ $? = 1 ] || return 0
    [ -z "$jobs" ] || return 0
    case $words in *games*) return 1 ;; esac
}

# From here on the courier takes nothing new. One that has been taken over can hold the lock itself:
# an update that somebody types goes on without it.
hold_off() {
    [ -f "$ROOT$UPDATING" ] || return 0
    exec 8<"$ROOT$UPDATING"
    lockf -s -t "$ASK_SECONDS" 8 || true
}

idle() {
    hold_off
    ! game_under_way || die "A game is being read: nothing changed. Try again when it is done, or first: hone stop"
}

refused() {
    die "$1 was refused. Over a connection this needs full disk access; type the command at the machine."
}

undo() {
    case $1 in
    opt) rmdir "$ROOT/opt" 2>/dev/null ;;
    programs)
        # The record goes last: with it gone, nothing here would be known as ours.
        rm -f "$LIVE/commit" &&
            find "$HERE_PROGRAMS" -mindepth 1 -maxdepth 1 ! -name record -exec rm -rf {} + &&
            rm -f "$RECORD" && rmdir "$HERE_PROGRAMS"
        ;;
    live) rm -f "$LIVE/commit" && rm -rf "${LIVE:?}" ;;
    group:*) dscl . -delete "/Groups/${1#group:}" >/dev/null 2>&1 ;;
    user:*)
        uid=$(dscl . -read "/Users/${1#user:}" UniqueID 2>/dev/null | awk '{ print $2 }')
        pkill -9 -u "${1#user:}" >/dev/null 2>&1
        dscl . -delete "/Users/${1#user:}" >/dev/null 2>&1
        # macOS starts helpers of its own (lsd) for an account for as long as there is one.
        case $uid in '' | *[!0-9]*) ;; *) pkill -9 -U "$uid" >/dev/null 2>&1 || true ;; esac
        ;;
    shared) rm -rf "$ROOT$SHARED" ;;
    exclusion) courier_does tmutil removeexclusion "$ROOT$SHARED" >/dev/null 2>&1 ;;
    sleep=*) pmset -c sleep "${1#sleep=}" ;;
    autorestart=*) pmset -c autorestart "${1#autorestart=}" ;;
    sudoers) rm -f "$ROOT$SUDOERS" ;;
    logs) rm -rf "$ROOT$LOGS" ;;
    daemon)
        stop_daemon "$LABEL"
        rm -f "$ROOT$PLIST"
        ;;
    trialdaemon)
        stop_daemon "$TRIAL_LABEL"
        rm -f "$ROOT$TRIAL_PLIST"
        ;;
    follow)
        stop_daemon "$FOLLOW_LABEL" "$FOLLOW_SECONDS"
        rm -f "$ROOT$FOLLOW_PLIST"
        rm -rf "$ROOT$FOLLOW"
        ;;
    localbin) rmdir "$ROOT/usr/local/bin" 2>/dev/null ;;
    word) rm -f "$ROOT$WORD" ;;
    app) rm -rf "$ROOT$STOP_APP" ;;
    esac
}

# Whether what a line of the record stands for is still there.
there() {
    case $1 in
    group:*) dscl . -read "/Groups/${1#group:}" RecordName >/dev/null 2>&1 ;;
    user:*) dscl . -read "/Users/${1#user:}" RecordName >/dev/null 2>&1 ;;
    shared) taken "$SHARED" ;;
    exclusion)
        taken "$SHARED" || return 1
        case $(tmutil isexcluded "$ROOT$SHARED" 2>/dev/null) in
        '[Excluded]'*) ;;
        *) return 1 ;;
        esac
        ;;
    sleep=*) [ "$(power sleep)" != "${1#sleep=}" ] ;;
    autorestart=*) [ "$(power autorestart)" != "${1#autorestart=}" ] ;;
    sudoers) taken "$SUDOERS" ;;
    logs) taken "$LOGS" ;;
    daemon) taken "$PLIST" || launchctl print "system/$LABEL" >/dev/null 2>&1 ;;
    trialdaemon) taken "$TRIAL_PLIST" || launchctl print "system/$TRIAL_LABEL" >/dev/null 2>&1 ;;
    follow)
        taken "$FOLLOW_PLIST" || taken "$FOLLOW" || launchctl print "system/$FOLLOW_LABEL" >/dev/null 2>&1
        ;;
    word) taken "$WORD" ;;
    app) taken "$STOP_APP" ;;
    programs) taken "$PROGRAMS" ;;
    live) taken "$PROGRAMS/live" ;;
    *) return 1 ;;
    esac
}

# Undoes each line given, and forgets only what is gone. `left` names the rest. The record and the
# folder it lies in go last, and only when nothing else is left.
take_back() {
    left=
    for key in "$@"; do
        case $key in programs | opt) continue ;; esac
        undo "$key"
        if there "$key"; then
            left="$left $key"
        else
            forget "$key"
        fi
    done
    [ -z "$left" ] || return 0
    ours_opt=
    for key in "$@"; do
        [ "$key" != opt ] || ours_opt=yes
    done
    for key in "$@"; do
        [ "$key" = programs ] || continue
        undo programs
        [ -z "$ours_opt" ] || undo opt
        ! there programs || left=" programs"
    done
}

say_left() {
    echo "left:$left"
    case $left in *user:* | *group:*)
        echo "Deleting an account may need full disk access: type the command at the machine."
        ;;
    esac
}

restart() {
    [ -z "$STOPPED" ] || ! has daemon || ! has_key || start_courier
}

# A failed or broken off run takes back what it made, the newest first.
back() {
    status=$?
    trap - EXIT INT TERM HUP
    [ "$status" = 0 ] && return
    set +e
    rm -rf "$NEW"
    # shellcheck disable=SC2086 # The keys are words.
    take_back $RUN
    [ -z "$left" ] || say_left >&2
    restart
    exit "$status"
}

guarded() {
    [ -n "$ROOT" ] || [ "$(id -u)" = 0 ] || die "Run this with sudo."
    set -e
    umask 022
}

# The account of every day is whoever root gave the folder of the stop word. An update that nobody
# typed takes the name from there; whoever types one has to be that same one.
everyday() { # "followed" when nobody typed it
    known=
    ! taken "$OWN/stop-here" || known=$(stat -f %Su "$ROOT$OWN/stop-here") || die "The everyday account cannot be told."
    if [ -n "${1:-}" ]; then
        [ -z "${SUDO_USER:-}" ] || die "This word is for the program that follows the releases."
        SUDO_USER=$known
    fi
    case ${SUDO_USER:-} in
    '' | root | "$COURIER_ACCOUNT" | "$FILM_ACCOUNT") die "Run this with sudo from the everyday account." ;;
    esac
    [ -z "$known" ] || [ "$known" = "$SUDO_USER" ] || die "Another account set this up: nothing changed."
}

# Film must never stay in a copy of the disk.
no_copies() {
    on=$(time_machine || true)
    listed=$(diskutil apfs listSnapshots "$ROOT/System/Volumes/Data" 2>/dev/null) || listed='Name:'
    case "$on $listed" in
    "no "*"Name:"*) die "A snapshot of the disk is there, or it cannot be told: nothing changed." ;;
    "no "*) ;;
    *) die "Time Machine is on, or it cannot be told: nothing changed." ;;
    esac
}

commit_named() {
    case $1 in
    *[!0-9a-f]* | '') die "Name the commit by its whole number." ;;
    esac
    [ ${#1} = 40 ] || die "Name the commit by its whole number."
}

mine() { # a line of the record, a path
    has "$1" || ! taken "$2" || die "$2 was there before: nothing changed."
}

# A folder root writes in, if it is there, is root's (or the one more named) to write and no
# other's.
roots_own() {
    taken "$1" || return 0
    found=$(stat -f '%Su %Lp' "$ROOT$1") || die "Whose $1 is cannot be told: nothing changed."
    case ${found% *} in
    root | "${2:-root}") ;;
    *) die "$1 is not root's: nothing changed." ;;
    esac
    case ${found#* } in
    *[2367]? | *[2367]) die "$1 can be written by others: nothing changed." ;;
    esac
}

# What is there without being written down is somebody else's.
nothing_foreign() {
    if taken "$PROGRAMS" && [ ! -f "$RECORD" ]; then
        die "$PROGRAMS was there before: nothing changed."
    fi
    for name in "$FILM_ACCOUNT" "$COURIER_ACCOUNT"; do
        for kind in group user; do
            has "$kind:$name" || ! there "$kind:$name" || die "The $kind $name was there before: nothing changed."
        done
    done
    mine shared "$SHARED"
    mine sudoers "$SUDOERS"
    mine logs "$LOGS"
    mine daemon "$PLIST"
    mine follow "$FOLLOW_PLIST"
    mine word "$WORD"
    mine app "$STOP_APP"
    roots_own /opt
    roots_own "$PROGRAMS"
    roots_own /usr/local/bin "$SUDO_USER"
    grep -q 'sudoers\.d' "$ROOT/etc/sudoers" 2>/dev/null || die "sudo reads no folder of rules: nothing changed."
}

make_programs() {
    [ -f "$RECORD" ] && return 0
    had_opt=yes
    if ! taken /opt; then
        had_opt=
        mkdir -p "$ROOT/opt"
    fi
    # Appears whole, with its record.
    rm -rf "$HERE_PROGRAMS.first"
    mkdir "$HERE_PROGRAMS.first"
    : >"$HERE_PROGRAMS.first/record"
    mv "$HERE_PROGRAMS.first" "$HERE_PROGRAMS"
    [ -n "$had_opt" ] || note opt
    note programs
}

git_here() {
    within "$GIT_SECONDS" env HOME="$NEW/repo" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
        GIT_ATTR_NOSYSTEM=1 GIT_NO_REPLACE_OBJECTS=1 GIT_TERMINAL_PROMPT=0 \
        git --git-dir="$NEW/repo" "$@"
}

fetch_code() {
    git_here init -q --bare --template=
    # Killed by `within`, git leaves its helper with a silent server, and the helper may hold the set-up's lock.
    git_here -c fetch.fsckObjects=true -c http.lowSpeedLimit=1 -c http.lowSpeedTime=60 \
        fetch -q --no-tags "$REPOSITORY" "$BRANCH" || die "The code could not be fetched."
    git_here merge-base --is-ancestor "$1" FETCH_HEAD || die "The commit is not on $BRANCH."
    before=$(installed)
    if [ -n "$before" ] && [ "$before" != "$1" ] && git_here merge-base --is-ancestor "$1" "$before"; then
        # Within the hour the updater would install the newer one again.
        [ -n "$FOLLOWED" ] || ! has follow ||
            die "This commit is older than what is installed, and the releases are followed. First: follow off"
        echo "warning: this commit is older than what was installed"
    fi
    mkdir "$NEW/source"
    git_here archive --format=tar -o "$NEW/source.tar" "$1" video/places video/vision video/livebarn \
        video/processor video/reviewer src/team/coaching/topics.json video/teach
    tar -xf "$NEW/source.tar" -C "$NEW/source"
}

line_of() { awk -v name="$1" '$1 == name { print $3, $4 }' "$2/video/places/own/parts.txt"; }

# Whether a part is the one in use, which has passed its hash and its trial: it is copied then, not
# fetched again.
same_part() {
    [ -n "$(installed)" ] && ! has "untried:$(installed)" || return 1
    [ "$(line_of "$1" "$LIVE")" = "$(line_of "$1" "$NEW/source")" ]
}

# $1 names a line of parts.txt, $2 is where it goes. Nothing is used before its hash holds.
part() {
    line=$(line_of "$1" "$NEW/source")
    [ -n "$line" ] || die "No part named $1."
    curl -q --fail --location --proto '=https' --retry 3 --connect-timeout 30 --max-time 900 \
        --silent --show-error -o "$2" "${line#* }"
    sum=$(shasum -a 256 "$2" | awk '{ print $1 }')
    [ "$sum" = "${line%% *}" ] || die "Wrong hash: $1."
}

# Each reference of a program or library below $1 that leads out of it and out of the system.
outside() {
    find "$1" -type f \( -name '*.so' -o -name '*.dylib' -o -perm -u+x \) -print | while IFS= read -r file; do
        # A file for two kinds of chip names itself once for each.
        own=$(otool -D "$file" 2>/dev/null | sed '/:$/d' | tr '\n' ' ')
        links=$(otool -L "$file") || die "otool failed."
        paths=$(otool -l "$file") || die "otool failed."
        printf '%s\n%s\n' "$links" "$paths" | awk -v file="$file" -v own="$own" -v top="$1" '
            function flat(path,    n, i, k, part, kept, out) {
                n = split(path, part, "/")
                for (i = 1; i <= n; i++) {
                    if (part[i] == "" || part[i] == ".") continue
                    if (part[i] == "..") { if (k) k--; continue }
                    kept[++k] = part[i]
                }
                for (i = 1; i <= k; i++) out = out "/" kept[i]
                return out
            }
            function of_system(path) {
                return path !~ /\.\./ && (index(path, "/usr/lib/") == 1 ||
                    (index(path, "/System/") == 1 && index(path, "/System/Volumes/") != 1))
            }
            function inside(path,    folder) {
                folder = file
                sub(/\/[^\/]*$/, "", folder)
                sub(/^@loader_path/, folder, path)
                sub(/^@executable_path/, top "/python/bin", path)
                return index(path, "/") == 1 && index(flat(path) "/", top "/") == 1
            }
            /^\t/ {
                name = substr($0, 2)
                sub(/ \([^()]*\)$/, "", name)
                if (index(" " own, " " name " ") || of_system(name)) next
                if (name ~ /^@rpath\// && name !~ /\.\./) { searched = 1; next }
                if (!inside(name)) print file ": " name
                next
            }
            $1 == "cmd" { search = $2 == "LC_RPATH" }
            search && $1 == "path" {
                if (!of_system($2 "/") && !inside($2)) away[++m] = $2
            }
            # A search path counts only for who has something looked for along it.
            END { if (searched) for (i = 1; i <= m; i++) print file ": " away[i] }'
    done
}

links_outside() {
    top=$(cd "$1" && pwd -P)
    find "$1" -type l -print | while IFS= read -r link; do
        to=$(readlink "$link")
        case $to in
        /*) echo "$link" ;;
        *)
            end=$(cd "$(dirname "$link")" && cd "$(dirname "$to")" 2>/dev/null && pwd -P) || end=
            case $end/ in "$top"/*) ;; *) echo "$link" ;; esac
            ;;
        esac
    done
}

# The frames of a film, one hash each.
frames() { within "$EXAM_SECONDS" "$@" -f framemd5 - </dev/null | awk -F', *' '!/^#/ { print $NF }'; }

# Drawn film, cut and read by the new ffmpeg and by the one of today: the same pictures. The
# other one belongs to whoever installed it, so it never runs as root. Where nobody watches, it is
# the one in use here: one that somebody else renews could hold every update up.
exam() {
    new=$NEW/live/bin/ffmpeg
    old=$ROOT/opt/homebrew/bin/ffmpeg
    [ -z "$FOLLOWED" ] || old=$LIVE/bin/ffmpeg
    set -- -nostdin -v error -f lavfi -i testsrc2=size=320x240:rate=10:duration=1 -c:v libx264 -pix_fmt yuv420p
    within "$EXAM_SECONDS" "$new" "$@" -f matroska - >"$NEW/drawn-new" </dev/null ||
        fault "$CHECKS" "The new ffmpeg could not cut a film."
    one=$(frames "$new" -nostdin -v error -i "$NEW/drawn-new")
    [ "$(printf '%s\n' "$one" | grep -c .)" = 10 ] || fault "$CHECKS" "The new ffmpeg did not read its film."
    within "$EXAM_SECONDS" "$NEW/live/bin/ffprobe" -v error "$NEW/drawn-new" </dev/null ||
        fault "$CHECKS" "The new ffprobe did not read a film."
    if [ ! -x "$old" ]; then
        echo "exam: no other ffmpeg here, the new one alone"
        return 0
    fi
    within "$EXAM_SECONDS" sudo -n -u "$SUDO_USER" -- "$old" "$@" -f matroska - >"$NEW/drawn-old" </dev/null ||
        die "Today's ffmpeg failed."
    for film in drawn-new drawn-old; do
        one=$(frames "$new" -nostdin -v error -i "$NEW/$film")
        two=$(frames sudo -n -u "$SUDO_USER" -- "$old" -nostdin -v error -i "$NEW/$film")
        [ -n "$one" ] && [ "$one" = "$two" ] || fault "$CHECKS" "The two ffmpeg read different pictures."
    done
    echo "exam: the same pictures"
}

installed() { cat "$LIVE/commit" 2>/dev/null || true; }

# The programs that follow the releases lie apart from the release they came with.
follow_programs() { # the folder of a release, where they go
    mkdir "$2"
    cp "$1/video/places/own/follow.py" "$1/video/places/own/setup.sh" "$2"
}

# The new one of them, before it may take the place of the old: it has to name what it would do, know
# the pinned key and refuse another. One that cannot would be the last to come by itself.
follow_exam() {
    ended=0
    within "$TRY_SECONDS" "$NEW/live/python/bin/python3" -I -B "$NEW/live/video/places/own/follow.py" try \
        ${FOLLOWED:+"$FOLLOWED"} </dev/null || ended=$?
    case $ended in
    0) ;;
    75) die "The new updater could not be tried now." ;;
    *) fault "$CHECKS" "The new updater did not pass. To update without it, first: follow off" ;;
    esac
}

# Python packages by their hashes, with nobody's settings.
packages() {
    within "$PIP_SECONDS" env PIP_CONFIG_FILE=/dev/null "$made/python/bin/python3" -I -B -m pip \
        --isolated install --quiet --require-hashes --only-binary=:all: --no-cache-dir \
        --disable-pip-version-check --retries 8 "$@" </dev/null
}

# All of one commit, made and checked beside the folder in use.
build() {
    rm -rf "$NEW"
    ulimit -f "$FILE_BLOCKS"
    made=$NEW/live
    mkdir -p "$NEW/repo" "$made/bin" "$made/video" "$made/weights" "$made/trial/video" \
        "$made/trial/src/team/coaching"
    fetch_code "$1"
    own=$NEW/source/video/places/own
    taught=$NEW/source/video/teach/requirements.txt
    if same_part python && cmp -s "$own/requirements.txt" "$LIVE/video/places/own/requirements.txt"; then
        cp -Rc "$LIVE/python" "$made/python"
    else
        part python "$NEW/python.tar.gz"
        tar -xzf "$NEW/python.tar.gz" -C "$made"
        packages -r "$own/requirements.txt"
    fi
    # What teaching needs lies apart: the film program never sees it.
    if same_part python && [ -d "$LIVE/teaching" ] && cmp -s "$taught" "$LIVE/trial/video/teach/requirements.txt"; then
        cp -Rc "$LIVE/teaching" "$made/teaching"
    else
        packages --no-deps --target "$made/teaching" -r "$taught"
    fi
    for name in ffmpeg ffprobe; do
        if same_part "$name"; then
            cp -c "$LIVE/bin/$name" "$made/bin/$name"
        else
            part "$name" "$NEW/$name.zip"
            unzip -q -o "$NEW/$name.zip" "$name" -d "$made/bin"
        fi
        chmod 755 "$made/bin/$name"
    done
    if same_part weights; then
        cp -c "$LIVE/weights/yolox.onnx" "$made/weights/yolox.onnx"
    else
        part weights "$made/weights/yolox.onnx"
    fi
    # The courier's own modules reach into the film program's, so root's copy holds both.
    cp -R "$NEW/source/video/places" "$made/video/places"
    for name in livebarn processor reviewer vision; do
        cp -R "$NEW/source/video/$name" "$made/video/$name"
        cp -R "$NEW/source/video/$name" "$made/trial/video/$name"
    done
    cp -R "$NEW/source/video/teach" "$made/trial/video/teach"
    cp "$NEW/source/src/team/coaching/topics.json" "$made/trial/src/team/coaching/topics.json"
    echo "$1" >"$made/commit"
    rm -rf "$NEW/repo" "$NEW/source" "$NEW/source.tar" "$NEW/python.tar.gz" "$NEW/ffmpeg.zip" "$NEW/ffprobe.zip"
    chown -R root:wheel "$NEW"
    chmod -R go-w,a+rX "$NEW"
    found=$(links_outside "$made")
    [ -z "$found" ] || fault "$CHECKS" "Links lead outside: $found"
    found=$(outside "$made")
    [ -z "$found" ] || fault "$CHECKS" "Libraries lead outside: $found"
    exam
    rm -f "$NEW/drawn-new" "$NEW/drawn-old"
    if has follow; then
        follow_exam
        follow_programs "$made" "$NEW/follow"
    fi
}

# The two folders change places in one step: `mv` cannot, and two renames have a gap between.
swap() { # the folder whose Python does it: always the one that has passed its trial; the two
    "$1/python/bin/python3" -I -B -c 'import ctypes, os, sys
here, there = map(os.fsencode, sys.argv[1:])
sys.exit(1 if ctypes.CDLL(None).renamex_np(here, there, 2) else 0)  # RENAME_SWAP
' "$2" "$3"
}

# The rule for sudo that was there before the update, put back whole. Where there is no copy,
# the rule in place was never changed. An empty one checks too, and is none.
rule_back() {
    [ -f "$NEW/sudoers.before" ] || return 0
    [ -s "$NEW/sudoers.before" ] || return 1
    visudo -c -q -f "$NEW/sudoers.before" && mv -f "$NEW/sudoers.before" "$ROOT$SUDOERS"
}

# A commit marked `untried` is never started (`courier.plist`); `old` names the one that had passed
# and lies in `new/live`. A run that was cut off leaves them, and the next one puts that one back.
# A courier that could not be started then, or by the run before, is started now.
recover() {
    [ -f "$RECORD" ] || return 0
    if has "untried:$(installed)" && [ -f "$NEW/live/commit" ] && has "old:$(cat "$NEW/live/commit")"; then
        stop_ours
        swap "$NEW/live" "$NEW/live" "$LIVE" || die "What was there before could not be put back: the courier stays off."
        echo "The last update did not finish: what was there before is back."
    fi
    # The code from before is in use: its packages and its rule belong to it.
    if has "old:$(installed)"; then
        supplies
        rule_back || die "The rule for sudo from before could not be put back."
    fi
    # shellcheck disable=SC2013 # Each line is one word.
    for line in $(grep -e '^untried:' -e '^old:' "$RECORD"); do
        [ "$line" = "untried:$(installed)" ] || forget "$line"
    done
    rm -rf "$NEW"
    STOPPED=
    [ -n "$(installed)" ] && ! has "untried:$(installed)" && has_key || return 0
    launchctl print "system/$LABEL" >/dev/null 2>&1 || (start_courier) || true
}

free_number() {
    users=$(dscl . -list /Users UniqueID) && groups=$(dscl . -list /Groups PrimaryGroupID) || return 1
    used=" $(printf '%s\n%s\n' "$users" "$groups" | awk '{ print $2 }' | tr '\n' ' ')"
    number=450
    while [ "$number" -lt 500 ]; do
        case $used in *" $number "*) number=$((number + 1)) ;; *) echo "$number" && return 0 ;; esac
    done
    return 1
}

# A hidden account without password or shell, with a group of its own.
account() {
    name=$1
    number=$( (dscl . -read "/Groups/$name" PrimaryGroupID 2>/dev/null || true) | awk '{ print $2 }')
    [ -n "$number" ] || number=$(free_number) || die "No number is free for an account."
    note "group:$name"
    dscl . -create "/Groups/$name" PrimaryGroupID "$number" || refused "Making an account"
    dscl . -create "/Groups/$name" Password '*' || refused "Making an account"
    note "user:$name"
    for pair in "UniqueID $number" "PrimaryGroupID $number" "UserShell /usr/bin/false" \
        "NFSHomeDirectory $2" "IsHidden 1" "Password *"; do
        dscl . -create "/Users/$name" "${pair%% *}" "${pair#* }" || refused "Making an account"
    done
}

folder() { # path, owner, mode
    mkdir -p "$ROOT$1"
    chown "$2" "$ROOT$1"
    chmod "$3" "$ROOT$1"
}

# A folder of the courier's, made as the courier: root follows nothing that the courier can change.
own_folder() { # path, mode
    [ ! -L "$ROOT$1" ] || die "$1 is a link: nothing more is done there."
    courier_does mkdir -p "$ROOT$1"
    courier_does chmod "$2" "$ROOT$1"
}

# The courier's place. Root makes its top once and does nothing inside it.
shared_folder() {
    note shared
    taken "$SHARED" || mkdir "$ROOT$SHARED"
    [ -d "$ROOT$SHARED" ] && [ ! -L "$ROOT$SHARED" ] || die "$SHARED is not a folder."
    [ "$(stat -f %Su "$ROOT$SHARED")" != root ] ||
        chown -h "$COURIER_ACCOUNT:$COURIER_ACCOUNT" "$ROOT$SHARED"
    own_folder "$SHARED" 711
    case $(tmutil isexcluded "$ROOT$SHARED" 2>/dev/null || true) in
    '[Excluded]'*) ;;
    *)
        note exclusion
        if ! courier_does tmutil addexclusion "$ROOT$SHARED" >/dev/null 2>&1; then
            forget exclusion
            echo "Leaving the folder out of Time Machine was refused."
        fi
        ;;
    esac
    own_folder "$HOME_DIR" 700
}

# Root's own, in a folder of root's: the list of what is installed, and who may stop what.
kept_folder() {
    folder "$OWN" root:wheel 755
    folder "$OWN/stop-here" "$SUDO_USER" 755
    folder "$OWN/stop-app" "$COURIER_ACCOUNT:$COURIER_ACCOUNT" 755
    if ! taken "$OWN/house.json"; then
        echo '[["ffmpeg", ""]]' >"$ROOT$OWN/house.json"
        chmod 644 "$ROOT$OWN/house.json"
    fi
}

# What the courier keeps of this commit: the list of its packages.
supplies() {
    [ ! -L "$ROOT$KEPT" ] || die "$KEPT is a link: nothing more is done there."
    courier_does sh -c 'mkdir -p "$1" && chmod 700 "$1" && rm -f "$1/needs.txt" && cat >"$1/needs.txt"' \
        sh "$ROOT$KEPT" <"$LIVE/video/places/own/requirements.txt"
}

# The last line has sudo become the program. Left above it as root, sudo is what the courier watches,
# so no job ever counts as the film's user's and the walls' trial fails.
sudo_rule() {
    # Its first word is one of these; a word listed alone takes nothing after it.
    words=
    for word in stop go end "loosen *" "program *" "refusals *" "leaves *" "needs *" \
        "teach *" "teach_refusals *" "teach_needs *"; do
        words="$words${words:+, }$PROGRAMS/live/video/places/film $word"
    done
    cat >"$NEW/sudoers" <<EOF
$COURIER_ACCOUNT ALL=($FILM_ACCOUNT) NOPASSWD: $words
Defaults!$PROGRAMS/live/video/places/film env_keep += "HONE_RUN_TOKEN HONE_YOLOX_PATH"
Defaults!$PROGRAMS/live/video/places/film !pam_session, !pam_setcred, !use_pty
EOF
    visudo -c -q -f "$NEW/sudoers" || die "The rule for sudo does not check."
    note sudoers
    mkdir -p "$ROOT/etc/sudoers.d"
    chmod 440 "$NEW/sudoers"
    mv -f "$NEW/sudoers" "$ROOT$SUDOERS"
}

power_setting() { # name, wanted
    now=$(power "$1")
    [ -n "$now" ] || die "pmset does not say: $1."
    [ "$now" = "$2" ] && return 0
    grep -q "^$1=" "$RECORD" || note "$1=$now"
    pmset -c "$1" "$2"
    [ "$(power "$1")" = "$2" ] || die "pmset did not take $1 $2: it still says $(power "$1")."
}

logs_and_words() {
    note logs
    folder "$LOGS" root:wheel 755
    # launchd opens it as the courier, who can make no file here: without it the courier never starts.
    : >>"$ROOT$LOGS/courier.log"
    chown "$COURIER_ACCOUNT" "$ROOT$LOGS/courier.log"
    : >>"$ROOT$UPDATING"
    if ! taken /usr/local/bin; then
        note localbin
        mkdir -p "$ROOT/usr/local/bin"
    fi
    note word
    # Made where only root writes: nobody can have laid a link there.
    word=$(mktemp "$NEW/word.XXXXXX")
    cat >"$word" <<EOF
#!/bin/sh
# Stops the courier's work on this machine, holds back games only, or lets it go on.
folder=$OWN/stop-here
case \${1:-} in
stop) word=none ;;
games) word=games ;;
go) word=all ;;
*)
    echo "usage: hone stop | games | go" >&2
    exit 64
    ;;
esac
umask 022
echo "\$word" >"\$folder/word.new" && mv -f "\$folder/word.new" "\$folder/word"
EOF
    chmod 755 "$word"
    mv -f "$word" "$ROOT$WORD"
    note app
    # Made whole beside the programs and moved there once. It never changes.
    [ -f "$ROOT$STOP_APP/Contents/MacOS/stop" ] && return 0
    rm -rf "$ROOT$STOP_APP" "$NEW/app"
    mkdir -p "$NEW/app/Contents/MacOS"
    cat >"$NEW/app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>stop</string>
<key>CFBundleIdentifier</key><string>$LABEL.stop</string>
<key>CFBundleName</key><string>Stop Hone</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
EOF
    printf '#!/bin/sh\nexec %s stop\n' "$WORD" >"$NEW/app/Contents/MacOS/stop"
    chmod 755 "$NEW/app/Contents/MacOS/stop"
    mv "$NEW/app" "$ROOT$STOP_APP"
}

at_screen() {
    case $(stat -f %Su "$ROOT/dev/console" 2>/dev/null || true) in
    root) echo no ;;
    '') echo "cannot tell" ;;
    *) echo yes ;;
    esac
}

# The walls around this very code, started by launchd as the courier will be: not from a shell.
trial() {
    packages=$ROOT$SHARED/packages
    own_folder "$SHARED/packages" 755
    courier_does rm -rf "$packages/trial"
    courier_does cp -R "$LIVE/trial" "$packages/trial"
    : >"$ROOT$LOGS/trial.log"
    chown "$COURIER_ACCOUNT" "$ROOT$LOGS/trial.log"
    note trialdaemon
    sed -e "s|>$LABEL<|>$TRIAL_LABEL<|" \
        -e "s|<string>places.courier</string>|<string>places.own.first_trial</string><string>$SHARED/packages/trial</string>|" \
        -e '/<key>KeepAlive<\/key>/d' -e '/<!-- refuse -->/,/<!-- \/refuse -->/d' -e "s|$LOGS/courier.log|$LOGS/trial.log|g" \
        "$LIVE/video/places/own/courier.plist" >"$ROOT$TRIAL_PLIST"
    chmod 644 "$ROOT$TRIAL_PLIST"
    stop_daemon "$TRIAL_LABEL" || die "The trial before this one does not end."
    first=$(at_screen)
    launchctl bootstrap system "$ROOT$TRIAL_PLIST" || die "The trial could not be started."
    waited=0
    ended=
    while [ -z "$ended" ] && [ "$waited" -lt "$TRIAL_SECONDS" ]; do
        ended=$( (launchctl print "system/$TRIAL_LABEL" 2>/dev/null || true) |
            awk -F' = ' '/last exit code/ && $2 ~ /^[0-9]+/ { print $2 + 0 }')
        [ -n "$ended" ] || sleep 1
        waited=$((waited + 1))
    done
    last=$(at_screen)
    undo trialdaemon
    forget trialdaemon
    courier_does rm -rf "$packages/trial"
    said=$(within "$ASK_SECONDS" grep -E '^(walls_|chip_not_used)' "$ROOT$LOGS/trial.log" || true)
    [ -z "$said" ] || printf '%s\n' "$said"
    case "$first $last" in
    *yes*) echo "somebody signed in during the trial: yes" ;;
    "no no") echo "somebody signed in during the trial: no" ;;
    *) echo "somebody signed in during the trial: cannot tell" ;;
    esac
    case $said in
    *chip_not_used*) echo "the chip answered: no" ;;
    *walls_slow*) echo "the chip answered: cannot tell" ;;
    *walls_held*) echo "the chip answered: yes" ;;
    *) echo "the chip answered: cannot tell" ;;
    esac
    case $ended:$said in
    0:*walls_held*) ;;
    *walls_failed*) fault "$WALLS" "The walls did not hold around this code." ;;
    *) fault "$CHECKS" "The trial of the walls did not come to its end." ;;
    esac
}

has_key() { taken "$KEPT/key"; }

start_courier() {
    note daemon
    cp "$LIVE/video/places/own/courier.plist" "$ROOT$PLIST.new"
    chmod 644 "$ROOT$PLIST.new"
    mv -f "$ROOT$PLIST.new" "$ROOT$PLIST"
    stop_daemon "$LABEL" || die "The courier does not end."
    launchctl bootstrap system "$ROOT$PLIST" || die "The courier could not be started."
}

install() {
    guarded
    commit_named "$1"
    everyday
    no_copies
    nothing_foreign
    [ ! -f "$RECORD" ] || alone
    idle
    recover
    before=$(installed)
    [ -z "$before" ] || [ "$before" = "$1" ] || die "Another commit is installed: use update."
    trap back EXIT
    trap 'exit 1' INT TERM HUP
    make_programs
    alone
    if [ -z "$before" ]; then
        build "$1"
        note live
        note "untried:$1"
        rm -rf "${LIVE:?}" # What is left of one that was half deleted.
        mv "$NEW/live" "$LIVE"
    fi
    stop_ours
    mkdir -p "$NEW"
    account "$FILM_ACCOUNT" /var/empty
    account "$COURIER_ACCOUNT" "$HOME_DIR"
    shared_folder
    kept_folder
    supplies
    sudo_rule
    power_setting sleep 0
    power_setting autorestart 1
    logs_and_words
    trial
    forget "untried:$1"
    if has_key; then
        start_courier
    else
        echo "No key yet: the courier is not started. Next: key"
    fi
    rm -rf "$NEW"
    echo "installed $1"
}

# `$before` is what was in use when this run began.
swap_back() {
    status=$?
    trap - EXIT INT TERM HUP
    [ "$status" = 0 ] && return
    set +e
    ! has trialdaemon || { undo trialdaemon && forget trialdaemon; }
    if [ "$(installed)" != "$before" ]; then
        if ! swap "$NEW/live" "$NEW/live" "$LIVE"; then
            echo "What was there before could not be put back: the courier stays off. Run again." >&2
            exit "${FAULT:-1}"
        fi
        supplies
    fi
    if ! rule_back; then
        echo "The rule for sudo from before could not be put back. Run again." >&2
        exit "${FAULT:-1}"
    fi
    forget "old:$before"
    forget "untried:$newer"
    rm -rf "$NEW"
    (restart) # One that is refused does not change how this ends: `recover` starts it.
    exit "${FAULT:-1}"
}

update() { # commit, "followed" when nobody typed it
    guarded
    commit_named "$1"
    case ${2:-} in '' | followed) FOLLOWED=${2:-} ;; *) die "Name the commit alone." ;; esac
    everyday "$FOLLOWED"
    [ -n "$(installed)" ] || die "Nothing is installed: use install."
    no_copies
    nothing_foreign
    alone
    # Who follows has seen to it that nothing is taken and nothing runs, or has waited long enough.
    [ -n "$FOLLOWED" ] || idle
    recover
    before=$(installed)
    newer=$1
    # Installed and never passed its trial, as a cut `install` leaves it: that is done over.
    if [ "$before" = "$newer" ] && has "untried:$before"; then
        install "$newer"
        return
    fi
    [ "$before" != "$newer" ] || die "That commit is installed: nothing changed."
    trap swap_back EXIT
    trap 'exit 1' INT TERM HUP
    build "$newer"
    # A game under way goes back to the app and is read elsewhere.
    stop_ours
    has "untried:$before" || note "old:$before"
    note "untried:$newer"
    swap "$LIVE" "$NEW/live" "$LIVE" || die "The new code could not be put in place."
    supplies
    # The new set-up's rule for sudo, with the one before at hand for a failed trial.
    if [ -f "$ROOT$SUDOERS" ]; then
        cp -p "$ROOT$SUDOERS" "$NEW/sudoers.copy"
        sync
        mv -f "$NEW/sudoers.copy" "$NEW/sudoers.before"
    fi
    sudo_rule
    logs_and_words
    trial
    forget "untried:$newer"
    ! has_key || start_courier
    forget "old:$before"
    # What is deleted now is the old code: a signal from here on must not put it back.
    trap - EXIT INT TERM HUP
    ! has follow || swap "$LIVE" "$NEW/follow" "$ROOT$FOLLOW/programs"
    rm -rf "$NEW"
    echo "updated to $1"
}

# A new key never leaves the machine; its hash does. It is used after `key use`. `key store` is the
# second one, for the learning store.
key() {
    guarded
    [ -n "$(installed)" ] || die "Nothing is installed."
    [ ! -L "$ROOT$KEPT" ] || die "$KEPT is a link: nothing more is done there."
    alone
    name=key
    if [ "${1:-}" = store ]; then
        name=store-key
        shift
    fi
    case ${1:-} in
    '')
        made=$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')
        [ ${#made} = 43 ] || die "No key could be made."
        printf '%s' "$made" | courier_does sh -c 'umask 077 && rm -f "$1.new" && cat >"$1.new"' sh "$ROOT$KEPT/$name"
        printf '%s' "$made" | shasum -a 256 | awk '{ print $1 }'
        ;;
    use)
        taken "$KEPT/$name.new" || die "There is no new key."
        courier_does mv -f "$ROOT$KEPT/$name.new" "$ROOT$KEPT/$name"
        ! has_key || start_courier
        echo "the new key is in use"
        ;;
    *) die "usage: setup.sh key [store] [use]" ;;
    esac
}

# The one line of who may sign, of a file with one public key. Whatever else it says is left out.
signer() {
    within "$ASK_SECONDS" sudo -n -u "$SUDO_USER" -- head -c 1000 "$1" | awk '
        NF { lines++; key = $1 " " $2 }
        END {
            if (lines != 1 || key !~ /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+\/]+$/ || length(key) != 80) exit 1
            print "hone namespaces=\"git\" " key
        }'
}

# From now on each new release is installed by itself, once all since this one is by this key.
follow_on() { # the file with the public key
    guarded
    everyday
    case $1 in /*) ;; *) die "Name the file with the public key by its whole path." ;; esac
    [ -n "$(installed)" ] || die "Nothing is installed: use install."
    nothing_foreign
    alone
    recover
    ! has "untried:$(installed)" || die "What is installed has not passed its trial."
    signs=$(signer "$1") || die "The file has to hold one ssh-ed25519 key and nothing else."
    own=$ROOT$FOLLOW
    if [ -f "$own/signers" ] && [ "$signs" != "$(cat "$own/signers")" ]; then
        die "Another key is pinned: nothing changed. First: follow off"
    fi
    trap back EXIT
    trap 'exit 1' INT TERM HUP
    note follow
    folder "$FOLLOW" root:wheel 755
    printf '%s\n' "$signs" >"$own/signers.new"
    "$LIVE/python/bin/python3" -I -B "$LIVE/video/places/own/follow.py" holds </dev/null ||
        die "What is installed is not by this key, or it cannot be told."
    stop_daemon "$FOLLOW_LABEL" "$FOLLOW_SECONDS" || die "The updater does not end."
    # From here on its clear ends are waited for.
    [ -f "$own/clear" ] || date +%s >"$own/clear"
    mv -f "$own/signers.new" "$own/signers"
    rm -rf "$own/programs"
    follow_programs "$LIVE" "$own/programs"
    cp "$LIVE/video/places/own/follow.plist" "$ROOT$FOLLOW_PLIST.new"
    chmod 644 "$ROOT$FOLLOW_PLIST.new"
    mv -f "$ROOT$FOLLOW_PLIST.new" "$ROOT$FOLLOW_PLIST"
    launchctl bootstrap system "$ROOT$FOLLOW_PLIST" || die "The updater could not be started."
    trap - EXIT INT TERM HUP
    echo "follows the releases signed by $(echo "${signs#* * }" | ssh-keygen -l -f - | awk '{ print $2 }')"
}

# An update of its own that runs is broken off first, and has put the old code back.
follow_off() {
    guarded
    [ -f "$RECORD" ] || die "Nothing is installed."
    stop_daemon "$FOLLOW_LABEL" "$FOLLOW_SECONDS" || die "The updater does not end: nothing changed."
    alone "$STOP_SECONDS"
    recover
    has follow || die "It does not follow the releases."
    undo follow
    ! there follow || die "The updater could not be taken away."
    forget follow
    echo "follows no releases"
}

remove() {
    guarded
    set +e
    if [ ! -f "$RECORD" ]; then
        echo "Nothing was set up here."
        return 0
    fi
    stop_daemon "$FOLLOW_LABEL" "$FOLLOW_SECONDS" || die "The updater does not end: nothing was removed."
    alone "$STOP_SECONDS"
    if ! stop_daemon "$LABEL" || ! stop_daemon "$TRIAL_LABEL" || ! end_cron || ! end_ours; then
        die "Processes of ours do not end: nothing was removed."
    fi
    # shellcheck disable=SC2046 # The keys are words.
    take_back $(awk '{ line[NR] = $0 } END { for (i = NR; i > 0; i--) print line[i] }' "$RECORD")
    if [ -n "$left" ]; then
        say_left
        return 1
    fi
    echo "left: nothing"
}

main() {
    case ${1:-} in
    look) look ;;
    install) install "${2:-}" ;;
    update) update "${2:-}" "${3:-}" ;;
    key) key "${2:-}" "${3:-}" ;;
    follow)
        case ${2:-} in
        on) follow_on "${3:-}" ;;
        off) follow_off ;;
        *) die "usage: setup.sh follow on <file with the public key> | off" ;;
        esac
        ;;
    remove) remove ;;
    # For `follow.py`: puts back what an update that was cut off left, and whether nothing is read.
    recover)
        guarded
        [ -f "$RECORD" ] || return 0
        alone
        recover
        ;;
    idle)
        guarded
        ! game_under_way
        ;;
    *)
        echo "usage: setup.sh look | install <commit> | update <commit> | key [store] [use] | follow on <file> | follow off | remove" >&2
        exit 64
        ;;
    esac
}

main "$@"
