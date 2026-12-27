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

# Tests give a made-up root and stand-ins on PATH. Root never takes either.
ROOT=${HONE_ROOT:-}
if [ -n "$ROOT" ]; then
    if [ "$(/usr/bin/id -u)" = 0 ]; then
        echo "A made-up root is refused for root." >&2
        exit 1
    fi
else
    PATH=/usr/bin:/bin:/usr/sbin:/sbin
fi
export PATH
export LC_ALL=C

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

    out=
    case $(tmutil isexcluded "$HOME/hone-lab" 2>/dev/null) in
    '[Excluded]'*) out=yes ;;
    '[Included]'*) out=no ;;
    esac
    say "hone-lab is left out of Time Machine" "${out:-cannot tell}"
    # A snapshot holds the whole disk, what is left out of backups too.
    if [ "${count:-0}" -gt 0 ] || { [ "$on" = yes ] && [ "$out" != yes ]; }; then
        say "hone-lab may lie in a snapshot" yes
    elif [ "$count" = 0 ]; then
        say "hone-lab may lie in a snapshot" no
    else
        say "hone-lab may lie in a snapshot" "cannot tell"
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

main() {
    case ${1:-} in
    look) look ;;
    *)
        echo "usage: setup.sh look" >&2
        exit 64
        ;;
    esac
}

main "$@"
