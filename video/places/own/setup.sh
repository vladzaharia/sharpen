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

# --- What follows changes the machine. Each thing made is first written down in a file of root's,
# so that `remove`, a failure and a second run know what is ours.

TRIAL_LABEL=$LABEL.trial
HERE_PROGRAMS=$ROOT$PROGRAMS
RECORD=$HERE_PROGRAMS/record
NEW=$HERE_PROGRAMS/new
HOME_DIR=$SHARED/home
KEPT=$HOME_DIR/.hone-courier
LOGS=/var/log/hone-courier
SUDOERS=/etc/sudoers.d/hone-courier
ROTATION=/etc/newsyslog.d/$LABEL.conf
PLIST=/Library/LaunchDaemons/$LABEL.plist
TRIAL_PLIST=/Library/LaunchDaemons/$TRIAL_LABEL.plist
STOP_APP="/Applications/Stop Hone.app"
CODE="python video bin trial"
TRIAL_SECONDS=900
RUN=

die() {
    echo "$*" >&2
    exit 1
}

has() { grep -qxF -- "$1" "$RECORD" 2>/dev/null; }

note() {
    has "$1" && return 0
    echo "$1" >>"$RECORD"
    RUN="$1 $RUN"
}

forget() {
    [ -f "$RECORD" ] || return 0
    grep -vxF -- "$1" "$RECORD" >"$RECORD.new" || true
    mv -f "$RECORD.new" "$RECORD"
}

recorded() { sed -n "s/^$1=//p" "$RECORD" 2>/dev/null | head -n 1; }

as() {
    who=$1
    shift
    sudo -n -u "$who" -- "$@"
}

stop_daemon() { launchctl bootout "system/$1" >/dev/null 2>&1 || true; }

refused() {
    die "$1 was refused. Over a connection this needs full disk access; type the command at the machine."
}

undo() {
    case $1 in
    opt) rmdir "$ROOT/opt" 2>/dev/null ;;
    programs) rm -rf "$HERE_PROGRAMS" ;;
    commit=*) for part in $CODE; do rm -rf "${HERE_PROGRAMS:?}/$part"; done ;;
    group:*) dscl . -delete "/Groups/${1#group:}" >/dev/null 2>&1 ;;
    user:*)
        pkill -9 -u "${1#user:}" >/dev/null 2>&1
        dscl . -delete "/Users/${1#user:}" >/dev/null 2>&1
        ;;
    shared) rm -rf "$ROOT$SHARED" ;;
    exclusion) tmutil removeexclusion "$ROOT$SHARED" >/dev/null 2>&1 ;;
    sleep=*) pmset -c sleep "${1#sleep=}" ;;
    autorestart=*) pmset -c autorestart "${1#autorestart=}" ;;
    sudoers) rm -f "$ROOT$SUDOERS" ;;
    rotation) rm -f "$ROOT$ROTATION" ;;
    logs) rm -rf "$ROOT$LOGS" ;;
    daemon)
        stop_daemon "$LABEL"
        rm -f "$ROOT$PLIST"
        ;;
    trialdaemon)
        stop_daemon "$TRIAL_LABEL"
        rm -f "$ROOT$TRIAL_PLIST"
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
    rotation) taken "$ROTATION" ;;
    logs) taken "$LOGS" ;;
    daemon) taken "$PLIST" || launchctl print "system/$LABEL" >/dev/null 2>&1 ;;
    trialdaemon) taken "$TRIAL_PLIST" || launchctl print "system/$TRIAL_LABEL" >/dev/null 2>&1 ;;
    word) taken "$WORD" ;;
    app) taken "$STOP_APP" ;;
    programs) taken "$PROGRAMS" ;;
    *) return 1 ;;
    esac
}

# A failed or broken off run takes back what it made, the newest first.
back() {
    status=$?
    trap - EXIT INT TERM HUP
    [ "$status" = 0 ] && return
    set +e
    rm -rf "$NEW"
    for key in $RUN; do
        undo "$key"
        [ "$key" = programs ] || forget "$key"
    done
    exit "$status"
}

guarded() {
    [ -n "$ROOT" ] || [ "$(id -u)" = 0 ] || die "Run this with sudo."
    set -e
    umask 022
}

everyday() {
    [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ] || die "Run this with sudo from the everyday account."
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
    mine rotation "$ROTATION"
    mine logs "$LOGS"
    mine daemon "$PLIST"
    mine trialdaemon "$TRIAL_PLIST"
    mine word "$WORD"
    mine app "$STOP_APP"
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
    HOME="$NEW/repo" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git --git-dir="$NEW/repo" "$@"
}

fetch_code() {
    git_here init -q --bare
    git_here -c fetch.fsckObjects=true fetch -q --no-tags "$REPOSITORY" "$BRANCH" || die "The code could not be fetched."
    git_here merge-base --is-ancestor "$1" FETCH_HEAD || die "The commit is not on $BRANCH."
    mkdir "$NEW/source"
    git_here archive --format=tar -o "$NEW/source.tar" "$1" video/places video/vision video/livebarn \
        video/processor video/reviewer src/team/coaching/topics.json
    tar -xf "$NEW/source.tar" -C "$NEW/source"
}

# $1 names a line of parts.txt, $2 is where it goes. Nothing is used before its hash holds.
part() {
    line=$(awk -v name="$1" '$1 == name { print $3, $4 }' "$NEW/source/video/places/own/parts.txt")
    [ -n "$line" ] || die "No part named $1."
    curl --fail --location --proto '=https' --retry 3 --connect-timeout 30 --max-time 900 \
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
frames() { "$@" -f framemd5 - </dev/null | awk -F', *' '!/^#/ { print $NF }'; }

# Drawn film, cut and read by the new ffmpeg and by the one of today: the same pictures. The
# other one belongs to whoever installed it, so it never runs as root.
exam() {
    new=$NEW/bin/ffmpeg
    old=$ROOT/opt/homebrew/bin/ffmpeg
    set -- -nostdin -v error -f lavfi -i testsrc2=size=320x240:rate=10:duration=1 -c:v libx264 -pix_fmt yuv420p
    "$new" "$@" -f matroska - >"$NEW/drawn-new" </dev/null || die "The new ffmpeg could not cut a film."
    one=$(frames "$new" -nostdin -v error -i "$NEW/drawn-new")
    [ "$(printf '%s\n' "$one" | grep -c .)" = 10 ] || die "The new ffmpeg did not read its film."
    "$NEW/bin/ffprobe" -v error "$NEW/drawn-new" </dev/null || die "The new ffprobe did not read a film."
    if [ ! -x "$old" ]; then
        echo "exam: no other ffmpeg here, the new one alone"
        return 0
    fi
    as "$SUDO_USER" "$old" "$@" -f matroska - >"$NEW/drawn-old" </dev/null || die "Today's ffmpeg failed."
    for film in drawn-new drawn-old; do
        one=$(frames "$new" -nostdin -v error -i "$NEW/$film")
        two=$(frames as "$SUDO_USER" "$old" -nostdin -v error -i "$NEW/$film")
        [ -n "$one" ] && [ "$one" = "$two" ] || die "The two ffmpeg read different pictures."
    done
    echo "exam: the same pictures"
}

# Everything that is to lie below the programs' folder, made and checked beside it.
build() {
    rm -rf "$NEW"
    mkdir -p "$NEW/repo" "$NEW/bin" "$NEW/video" "$NEW/trial/video" "$NEW/trial/src/team/coaching"
    fetch_code "$1"
    own=$NEW/source/video/places/own
    part python "$NEW/python.tar.gz"
    tar -xzf "$NEW/python.tar.gz" -C "$NEW"
    for name in ffmpeg ffprobe; do
        part "$name" "$NEW/$name.zip"
        unzip -q -o "$NEW/$name.zip" "$name" -d "$NEW/bin"
        chmod 755 "$NEW/bin/$name"
    done
    "$NEW/python/bin/python3" -I -B -m pip --isolated install --quiet --require-hashes --only-binary=:all: \
        --no-cache-dir --disable-pip-version-check -r "$own/requirements.txt" </dev/null
    part weights "$NEW/yolox.onnx"
    # The courier's own modules reach into the film program's, so root's copy holds both.
    cp -R "$NEW/source/video/places" "$NEW/video/places"
    for name in livebarn processor reviewer vision; do
        cp -R "$NEW/source/video/$name" "$NEW/video/$name"
        cp -R "$NEW/source/video/$name" "$NEW/trial/video/$name"
    done
    cp "$NEW/source/src/team/coaching/topics.json" "$NEW/trial/src/team/coaching/topics.json"
    rm -rf "$NEW/repo" "$NEW/source" "$NEW/source.tar" "$NEW/python.tar.gz" "$NEW/ffmpeg.zip" "$NEW/ffprobe.zip"
    chown -R root:wheel "$NEW"
    chmod -R go-w,a+rX "$NEW"
    found=$(links_outside "$NEW")
    [ -z "$found" ] || die "Links lead outside: $found"
    found=$(outside "$NEW")
    [ -z "$found" ] || die "Libraries lead outside: $found"
    exam
    rm -f "$NEW/drawn-new" "$NEW/drawn-old"
}

put_in_place() {
    for name in $CODE; do
        rm -rf "${HERE_PROGRAMS:?}/$name"
        mv "$NEW/$name" "$HERE_PROGRAMS/$name"
    done
}

free_number() {
    used=" $( (dscl . -list /Users UniqueID && dscl . -list /Groups PrimaryGroupID) | awk '{ print $2 }' | tr '\n' ' ')"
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

shared_folder() {
    note shared
    folder "$SHARED" "$COURIER_ACCOUNT:$COURIER_ACCOUNT" 711
    case $(tmutil isexcluded "$ROOT$SHARED" 2>/dev/null || true) in
    '[Excluded]'*) ;;
    *)
        note exclusion
        if ! tmutil addexclusion "$ROOT$SHARED" >/dev/null 2>&1; then
            forget exclusion
            echo "Leaving the folder out of Time Machine was refused."
        fi
        ;;
    esac
    folder "$HOME_DIR" "$COURIER_ACCOUNT:$COURIER_ACCOUNT" 700
    folder "$SHARED/weights" root:wheel 755
    folder "$SHARED/stop-here" "$SUDO_USER" 755
    folder "$SHARED/stop-app" "$COURIER_ACCOUNT:$COURIER_ACCOUNT" 755
    if ! taken "$SHARED/house.json"; then
        echo '[["ffmpeg", ""]]' >"$ROOT$SHARED/house.json"
        chmod 644 "$ROOT$SHARED/house.json"
    fi
}

# What the courier reads and root brought: the weights, and the list of what is installed.
supplies() {
    if [ -f "$NEW/yolox.onnx" ]; then
        mv -f "$NEW/yolox.onnx" "$ROOT$SHARED/weights/yolox.onnx"
        chmod 644 "$ROOT$SHARED/weights/yolox.onnx"
    fi
    # As the courier: root follows nothing in a folder that is the courier's.
    as "$COURIER_ACCOUNT" sh -c 'mkdir -p "$1" && chmod 700 "$1" && cat >"$1/needs.txt"' sh "$ROOT$KEPT" \
        <"$HERE_PROGRAMS/video/places/own/requirements.txt"
}

sudo_rule() {
    cat >"$NEW/sudoers" <<EOF
$COURIER_ACCOUNT ALL=($FILM_ACCOUNT) NOPASSWD: $PROGRAMS/video/places/film *
Defaults!$PROGRAMS/video/places/film env_keep += "HONE_RUN_TOKEN HONE_YOLOX_PATH"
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
}

logs_and_words() {
    note logs
    folder "$LOGS" root:wheel 755
    note rotation
    mkdir -p "$ROOT/etc/newsyslog.d"
    echo "$LOGS/courier.log 644 3 1024 * NJ" >"$ROOT$ROTATION"
    if ! taken /usr/local/bin; then
        note localbin
        mkdir -p "$ROOT/usr/local/bin"
    fi
    note word
    cat >"$ROOT$WORD.new" <<EOF
#!/bin/sh
# Stops the courier's work on this machine, holds back games only, or lets it go on.
folder=$SHARED/stop-here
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
    chmod 755 "$ROOT$WORD.new"
    mv -f "$ROOT$WORD.new" "$ROOT$WORD"
    note app
    mkdir -p "$ROOT$STOP_APP/Contents/MacOS"
    cat >"$ROOT$STOP_APP/Contents/Info.plist" <<EOF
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
    printf '#!/bin/sh\nexec %s stop\n' "$WORD" >"$ROOT$STOP_APP/Contents/MacOS/stop"
    chmod 755 "$ROOT$STOP_APP/Contents/MacOS/stop"
}

# The walls around this very code, started by launchd as the courier will be: not from a shell.
trial() {
    packages=$ROOT$SHARED/packages
    folder "$SHARED/packages" "$COURIER_ACCOUNT:$COURIER_ACCOUNT" 755
    rm -rf "$packages/trial"
    cp -R "$HERE_PROGRAMS/trial" "$packages/trial"
    chown -R "$COURIER_ACCOUNT:$COURIER_ACCOUNT" "$packages/trial"
    : >"$ROOT$LOGS/trial.log"
    chown "$COURIER_ACCOUNT" "$ROOT$LOGS/trial.log"
    note trialdaemon
    sed -e "s|>$LABEL<|>$TRIAL_LABEL<|" \
        -e "s|<string>places.courier</string>|<string>places.own.first_trial</string><string>$SHARED/packages/trial</string>|" \
        -e '/<key>KeepAlive<\/key>/d' -e "s|$LOGS/courier.log|$LOGS/trial.log|g" \
        "$HERE_PROGRAMS/video/places/own/courier.plist" >"$ROOT$TRIAL_PLIST"
    chmod 644 "$ROOT$TRIAL_PLIST"
    stop_daemon "$TRIAL_LABEL"
    launchctl bootstrap system "$ROOT$TRIAL_PLIST" || die "The trial could not be started."
    waited=0
    ended=
    while [ -z "$ended" ] && [ "$waited" -lt "$TRIAL_SECONDS" ]; do
        ended=$( (launchctl print "system/$TRIAL_LABEL" 2>/dev/null || true) |
            awk -F' = ' '/last exit code/ && $2 ~ /^[0-9]+/ { print $2 + 0 }')
        [ -n "$ended" ] || sleep 1
        waited=$((waited + 1))
    done
    undo trialdaemon
    forget trialdaemon
    rm -rf "$packages/trial"
    said=$(grep '^walls_' "$ROOT$LOGS/trial.log" || true)
    [ -z "$said" ] || printf '%s\n' "$said"
    case $(stat -f %Su "$ROOT/dev/console" 2>/dev/null || true) in
    root) echo "somebody signed in during the trial: no" ;;
    '') echo "somebody signed in during the trial: cannot tell" ;;
    *) echo "somebody signed in during the trial: yes" ;;
    esac
    case $said in
    *walls_held*) echo "the chip answered: yes" ;;
    *chip*) echo "the chip answered: no" ;;
    *) echo "the chip answered: cannot tell" ;;
    esac
    case $ended:$said in
    0:*walls_held*) ;;
    *) die "The walls did not hold around this code." ;;
    esac
}

has_key() { taken "$KEPT/key"; }

start_courier() {
    note daemon
    cp "$HERE_PROGRAMS/video/places/own/courier.plist" "$ROOT$PLIST"
    chmod 644 "$ROOT$PLIST"
    stop_daemon "$LABEL"
    launchctl bootstrap system "$ROOT$PLIST" || die "The courier could not be started."
}

set_commit() {
    sed '/^commit=/d' "$RECORD" >"$RECORD.new"
    mv -f "$RECORD.new" "$RECORD"
    note "commit=$1"
}

# A swap of folders that was broken off goes back before anything else.
restore() {
    [ -d "$HERE_PROGRAMS/old" ] || return 0
    for name in $CODE; do
        [ -d "$HERE_PROGRAMS/old/$name" ] || continue
        rm -rf "${HERE_PROGRAMS:?}/$name"
        mv "$HERE_PROGRAMS/old/$name" "$HERE_PROGRAMS/$name"
    done
    rm -rf "$HERE_PROGRAMS/old"
}

install() {
    guarded
    commit_named "$1"
    everyday
    no_copies
    nothing_foreign
    before=$(recorded commit)
    [ -z "$before" ] || [ "$before" = "$1" ] || die "Another commit is installed: use update."
    trap back EXIT
    trap 'exit 1' INT TERM HUP
    make_programs
    restore
    if [ -z "$before" ]; then
        build "$1"
        note "commit=$1"
        put_in_place
    fi
    mkdir -p "$NEW"
    account "$FILM_ACCOUNT" /var/empty
    account "$COURIER_ACCOUNT" "$HOME_DIR"
    shared_folder
    supplies
    sudo_rule
    power_setting sleep 0
    power_setting autorestart 1
    logs_and_words
    trial
    if has_key; then
        start_courier
    else
        echo "No key yet: the courier is not started. Next: key"
    fi
    rm -rf "$NEW"
    echo "installed $1"
}

swap_back() {
    status=$?
    trap - EXIT INT TERM HUP
    [ "$status" = 0 ] && return
    set +e
    rm -rf "$NEW"
    undo trialdaemon
    forget trialdaemon
    if [ -d "$HERE_PROGRAMS/old" ]; then
        restore
        supplies
    fi
    ! has_key || start_courier
    exit "$status"
}

update() {
    guarded
    commit_named "$1"
    everyday
    [ -n "$(recorded commit)" ] || die "Nothing is installed: use install."
    no_copies
    trap swap_back EXIT
    trap 'exit 1' INT TERM HUP
    restore
    build "$1"
    # A game under way goes back to the app and is read elsewhere.
    stop_daemon "$LABEL"
    mkdir "$HERE_PROGRAMS/old"
    for name in $CODE; do
        mv "$HERE_PROGRAMS/$name" "$HERE_PROGRAMS/old/$name"
        mv "$NEW/$name" "$HERE_PROGRAMS/$name"
    done
    supplies
    logs_and_words
    trial
    # Renamed first: a folder half removed is never put back.
    rm -rf "$HERE_PROGRAMS/done"
    mv "$HERE_PROGRAMS/old" "$HERE_PROGRAMS/done"
    set_commit "$1"
    rm -rf "$HERE_PROGRAMS/done" "$NEW"
    ! has_key || start_courier
    echo "updated to $1"
}

# A new key never leaves the machine; its hash does. It is used after `key use`.
key() {
    guarded
    [ -n "$(recorded commit)" ] || die "Nothing is installed."
    case ${1:-} in
    '')
        made=$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')
        [ ${#made} = 43 ] || die "No key could be made."
        printf '%s' "$made" | as "$COURIER_ACCOUNT" sh -c 'umask 077 && cat >"$1/key.new"' sh "$ROOT$KEPT"
        printf '%s' "$made" | shasum -a 256 | awk '{ print $1 }'
        ;;
    use)
        taken "$KEPT/key.new" || die "There is no new key."
        as "$COURIER_ACCOUNT" mv -f "$ROOT$KEPT/key.new" "$ROOT$KEPT/key"
        start_courier
        echo "the new key is in use"
        ;;
    *) die "usage: setup.sh key [use]" ;;
    esac
}

remove() {
    guarded
    set +e
    if [ ! -f "$RECORD" ]; then
        echo "Nothing was set up here."
        return 0
    fi
    lines=$(awk '{ line[NR] = $0 } END { for (i = NR; i > 0; i--) print line[i] }' "$RECORD")
    left=
    for key in $lines; do
        case $key in programs | opt | commit=*) continue ;; esac
        undo "$key"
        if there "$key"; then
            left="$left $key"
        else
            forget "$key"
        fi
    done
    if [ -z "$left" ]; then
        ours_opt=
        ! has opt || ours_opt=yes
        undo programs
        [ -z "$ours_opt" ] || undo opt
        ! there programs || left=" programs"
    fi
    if [ -n "$left" ]; then
        echo "left:$left"
        case $left in *user:* | *group:*)
            echo "Deleting an account may need full disk access: type the command at the machine."
            ;;
        esac
        return 1
    fi
    echo "left: nothing"
}

main() {
    case ${1:-} in
    look) look ;;
    install) install "${2:-}" ;;
    update) update "${2:-}" ;;
    key) key "${2:-}" ;;
    remove) remove ;;
    *)
        echo "usage: setup.sh look | install <commit> | update <commit> | key [use] | remove" >&2
        exit 64
        ;;
    esac
}

main "$@"
