#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || die 'run as root'
action=${1:-install}
choice=auto
case $action in
    install)
        case "${2:-}" in
            "") ;;
            --lan-interface=*) choice=${2#*=}; [[ -n $choice && $choice != auto && $choice != loopback ]] || die 'choose a specific interface' ;;
            --loopback) choice=loopback ;;
            *) die 'usage: install-admin.sh install [--lan-interface=DEVICE|--loopback]' ;;
        esac
        (( $# <= 2 )) || die 'unexpected arguments'
        ;;
    rollback|uninstall|recover|recover-before-start) (( $# <= 1 )) || die 'unexpected arguments' ;;
    *) die 'usage: install-admin.sh [install|rollback|uninstall|recover]' ;;
esac
source_dir=$(cd -- "$(dirname -- "$0")/.." && pwd)
app=/opt/overseas-cache-v2
etc=/etc/nginx/overseas-cache
state=/var/lib/overseas-cache-admin
state_password=$state/admin-password.json
history=/var/lib/overseas-cache-installer
journal=$history/pending-install
in_progress=/run/overseas-cache-installer.active
recovery_dir=/usr/local/lib/overseas-cache
upstream=/etc/nginx/conf.d/proxy-cache.conf
site=/etc/nginx/sites-available/overseas-cache
enabled=/etc/nginx/sites-enabled/overseas-cache
nginx_startup=/etc/systemd/system/nginx.service.d/overseas-cache-startup.conf
lock=$etc/.config.lock
legacy_lock=/run/overseas-cache-admin.lock
units=(ws-fanout.service overseas-cache-admin.service overseas-cache-config.service overseas-cache-config.socket overseas-cache-diagnostics.service)
paths=("$upstream" "$site" "$enabled" "$etc/settings.conf" "$etc/admin-password.json"
    "$etc/admin-v2.env" "$state_password" "$app" "$nginx_startup"
    /etc/systemd/system/overseas-cache-nginx-check.service
    /etc/logrotate.d/overseas-cache-v2)
for unit in "${units[@]}"; do paths+=("/etc/systemd/system/$unit"); done
for cmd in nginx systemctl flock install runuser awk dpkg tar sha256sum timeout; do command -v "$cmd" >/dev/null || die "missing $cmd"; done

if [[ $action == install ]]; then
    [[ -x $source_dir/bin/overseas-ops && -f $source_dir/build.json ]] ||
        die 'run from a complete V2 release archive (see docs/DEPLOYMENT.md)'
    "$source_dir/bin/overseas-ops" preflight --installer-prerequisites ||
        die 'host prerequisites failed; resolve the reported deployment blockers'
fi

process_start() {
    local pid=$1 stat
    local fields=()
    IFS= read -r stat < "/proc/$pid/stat" || return 1
    read -r -a fields <<< "${stat##*) }"
    [[ "${fields[0]:-}" != Z && "${fields[0]:-}" != X && "${fields[19]:-}" =~ ^[0-9]+$ ]] || return 1
    printf '%s\n' "${fields[19]}"
}
live_activation() {
    local pid started extra
    [[ -f $in_progress && ! -L $in_progress ]] || return 1
    IFS=' ' read -r pid started extra < "$in_progress" || return 1
    [[ $pid =~ ^[1-9][0-9]*$ && $started =~ ^[0-9]+$ && -z $extra ]] || return 1
    [[ $(process_start "$pid" 2>/dev/null) == "$started" ]] || return 1
    [[ /proc/$pid/fd/8 -ef $history/install.lock ]] || return 1
    # The lock belongs to the installer's open file description.
    grep -qE '^lock:[[:space:]].*FLOCK[[:space:]]+ADVISORY[[:space:]]+WRITE' "/proc/$pid/fdinfo/8" 2>/dev/null
}
allow_activation() {
    local owner=$BASHPID started temporary
    started=$(process_start "$owner") || return 1
    temporary=$(mktemp -- /run/.overseas-cache-activation.XXXXXX) || return 1
    printf '%s %s\n' "$owner" "$started" > "$temporary" || return 1
    mv -fT -- "$temporary" "$in_progress"
}
mkdir -p "$history" "$etc" "$etc/backups"
chmod 700 "$history" "$etc" "$etc/backups"
exec 8>>"$history/install.lock"
if [[ $action == recover-before-start ]]; then
    if ! flock -n 8; then
        # Starting a validated trial is the only installer-owned reentry.
        if live_activation; then exit 0; fi
        die 'service start blocked by an active installation or a retained lock'
    fi
else
    flock -w 30 8 || die 'another installer is running'
fi
rm -f -- "$in_progress"
touch "$lock" "$legacy_lock"
chmod 600 "$lock" "$legacy_lock"
exec 7<>"$legacy_lock"
exec 9<>"$lock"
if [[ $action == recover-before-start ]]; then
    flock -n 7 && flock -n 9 || die 'service start blocked by an active configuration transaction'
else
    flock -w 30 7 || die 'another V1 configuration operation is running'
    flock -w 85 9 || die 'another configuration transaction is running'
fi

install_atomic() {
    local input=$1 destination=$2 mode=$3 temporary
    temporary=$(mktemp -- "$(dirname "$destination")/.overseas-install.XXXXXX")
    install -m "$mode" "$input" "$temporary"
    mv -fT -- "$temporary" "$destination"
}
# Optional observability only. Keep this outside all transaction decisions.
record_recovery_phase() (
    local stage=$1 boot temporary transaction=-
    IFS= read -r boot < /proc/sys/kernel/random/boot_id || exit
    [[ $boot =~ ^[a-f0-9-]{36}$ ]] || exit
    for marker in "$journal" "$etc/backups/pending" "$etc/backups/pending-start"; do
        if [[ -f $marker && ! -L $marker ]]; then
            read -r transaction _ < "$marker" || [[ -n $transaction ]] || exit
            break
        fi
    done
    if [[ $transaction == - && $stage != recovered ]]; then exit; fi
    [[ $transaction =~ ^[A-Za-z0-9.-]{1,120}$ ]] || exit
    temporary=$(mktemp -- /run/.overseas-cache-recovery.XXXXXX) || exit
    trap 'rm -f -- "$temporary"' EXIT
    printf '1 %s %(%s)T %s %s\n' "$boot" -1 "$stage" "$transaction" > "$temporary" || exit
    mv -fT -- "$temporary" /run/overseas-cache-recovery.status
)
event() {
    printf 'overseas-cache event=%s result=%s\n' "$1" "$2" >&2
    case "$1:$2" in
        recovery-gate:waiting-for-upstream-dns|nginx-check:upstream-dns-unavailable) record_recovery_phase waiting-dns || true ;;
        recovery-gate:waiting-for-validation|nginx-check:validation-timeout) record_recovery_phase validating || true ;;
        nginx-check:invalid-configuration) record_recovery_phase configuration-invalid || true ;;
        installation-restore:snapshot-invalid) record_recovery_phase snapshot-invalid || true ;;
        installation-rollback:pending|installation-restore:nginx-validation-failed) record_recovery_phase blocked || true ;;
        installation-rollback:complete|installation-restore:complete) record_recovery_phase recovered || true ;;
    esac
}
nginx_check() {
    local output status
    record_recovery_phase validating || true
    if output=$(LC_ALL=C timeout --kill-after=2s 20s nginx -t -q 2>&1); then return 0; else status=$?; fi
    if (( status == 124 || status == 137 )); then
        event nginx-check validation-timeout
        return 76
    elif [[ $output == *'host not found in upstream'* ]]; then
        event nginx-check upstream-dns-unavailable
        return 75
    else
        event nginx-check invalid-configuration
    fi
    return 1
}
wait_for_recovery_dns() {
    local status
    # A dependent job that has not reached ExecStart cannot use Restart=.
    while true; do
        if "$@"; then return 0; else status=$?; fi
        case $status in
            75) event recovery-gate waiting-for-upstream-dns ;;
            76) event recovery-gate waiting-for-validation ;;
            *) return "$status" ;;
        esac
        sleep 10
    done
}
nginx_activate() {
    local operation=start
    nginx_check || return 1
    if systemctl is-active --quiet nginx; then operation=reload; fi
    record_recovery_phase starting || true
    if ! systemctl "$operation" nginx || ! systemctl is-active --quiet nginx; then
        event "nginx-$operation" failed
        return 1
    fi
    event "nginx-$operation" ok
}
valid_captured_password() {
    local file=$1 size
    [[ ! -L $file ]] || return 1
    [[ -e $file ]] || return 0
    [[ -f $file ]] || return 1
    size=$(stat -c %s -- "$file") || return 1
    (( size <= 16 * 1024 ))
}
capture_password() {
    local directory=$1 archive
    archive=$(mktemp -- "$directory/.password-archive.XXXXXX")
    # Archive the leaf without following links or walking a substituted
    # directory. The private staging archive bounds even a changing file.
    if ! (ulimit -c 0; ulimit -f 64; tar --no-recursion -cf "$archive" -C / -- "${state_password#/}") ||
        ! tar -xf "$archive" -C "$directory" ||
        [[ ! -f $directory$state_password ]] ||
        ! valid_captured_password "$directory$state_password"; then
        rm -f -- "$archive"
        die 'unsafe Admin password record in installation snapshot'
    fi
    rm -f -- "$archive"
}
remember() {
    local directory=$1 path unit
    mkdir "$directory"
    if systemctl is-active --quiet nginx; then
        printf 'active\n' > "$directory/nginx.state"
    else
        printf 'stopped\n' > "$directory/nginx.state"
    fi
    for path in "${paths[@]}"; do
        if [[ ! -e $path && ! -L $path ]]; then continue; fi
        if [[ $path == "$state_password" ]]; then
            capture_password "$directory"
        else
            cp -a --parents -- "$path" "$directory"
        fi
    done
    for unit in "${units[@]}"; do
        if systemctl is-enabled --quiet "$unit" 2>/dev/null; then touch "$directory/$unit.enabled"; fi
        if systemctl is-active --quiet "$unit" 2>/dev/null; then touch "$directory/$unit.active"; fi
    done
}
stop_managed_unit() {
    local unit=$1 load_state active_state
    load_state=$(systemctl show --value -p LoadState "$unit") || return 1
    if [[ $load_state == not-found ]]; then
        active_state=$(systemctl show --value -p ActiveState "$unit") || return 1
        [[ $active_state != inactive ]] || return 0
    fi
    systemctl stop "$unit"
}
stop_v2() {
    local unit
    for unit in overseas-cache-diagnostics.service overseas-cache-admin.service overseas-cache-config.socket overseas-cache-config.service ws-fanout.service; do
        stop_managed_unit "$unit" || return 1
    done
}
read_legacy_renderer_settings() {
    awk '
        /^[ \t]*set[ \t]+\$render_(channel|account|token)[ \t]+/ {
            if (++seen[$2] > 1) exit 1
            print
            count++
        }
        END { if (count != 3) exit 1 }
    ' "$1"
}
verify_snapshot() {
    local directory=$1 expected=$2 actual
    [[ -d $directory && ! -L $directory ]] || return 1
    valid_captured_password "$directory$state_password" || return 1
    if [[ -n $expected ]]; then
        [[ $expected =~ ^[0-9a-f]{64}$ ]] || return 1
        actual=$(snapshot_digest "$directory") || return 1
        [[ $actual == "$expected" ]] || return 1
    elif [[ -f $directory/.sha256 ]]; then
        IFS= read -r expected < "$directory/.sha256" || return 1
        [[ -n $expected ]] || return 1
        verify_snapshot "$directory" "$expected" || return 1
    else
        # Previously shipped snapshots have no checksum. Validate the
        # essential dependencies implied by the saved service files.
        if [[ -e $directory$site || -L $directory$enabled ]]; then
            [[ -s $directory$site && -s $directory$upstream ]] || return 1
            local settings=$directory$etc/settings.conf
            if [[ -e $settings || -L $settings ]]; then
                [[ -s $settings ]] || return 1
            else
                read_legacy_renderer_settings "$directory$site" >/dev/null || return 1
            fi
        fi
        if grep -qsF "$app/bin/" "$directory/etc/systemd/system/overseas-cache-admin.service"; then
            [[ -x $directory$app/bin/overseas-admin && -x $directory$app/bin/ws-fanout &&
                -x $directory$app/bin/config-helper && -s $directory$etc/admin-v2.env &&
                -s $directory$state/admin-password.json ]] || return 1
        fi
    fi
}
snapshot_digest() (
    set -o pipefail
    cd -- "$1" || exit 1
    # Exclude the seal itself. The sorted archive covers names, file bytes,
    # links, modes, ownership and saved systemd state markers.
    find . -mindepth 1 -maxdepth 1 ! -name .sha256 -print0 |
        LC_ALL=C sort -z |
        LC_ALL=C tar --sort=name -cf - --null -T - |
        sha256sum | cut -d ' ' -f 1
)
restore() {
    local directory=$1 mode=$2 path unit load_state status=0
    if [[ $mode == online ]]; then
        stop_v2 || return 1
    else
        # A socket has no MainPID. Close the trial listener before restoring
        # its definition so systemd cannot retain an orphaned socket.
        stop_managed_unit overseas-cache-config.socket || return 1
        stop_managed_unit overseas-cache-diagnostics.service || return 1
    fi
    for unit in "${units[@]}"; do
        if ! systemctl disable --no-reload "$unit" >/dev/null 2>&1; then
            load_state=$(systemctl show --value -p LoadState "$unit") || return 1
            [[ $load_state == not-found ]] || { printf 'Cannot disable %s during restoration.\n' "$unit" >&2; return 1; }
        fi
    done
    for path in "${paths[@]}"; do
        rm -rf -- "$path" || return 1
        if [[ -e $directory$path || -L $directory$path ]]; then
            mkdir -p "$(dirname "$path")" && cp -a -- "$directory$path" "$path" || return 1
        fi
    done
    for unit in "${units[@]}"; do
        if [[ -f $directory/$unit.enabled ]]; then systemctl enable --no-reload "$unit" >/dev/null || status=1; fi
    done
    systemctl daemon-reload || return 1
    (( status == 0 )) || return 1
    if [[ $mode == boot ]]; then
        wait_for_recovery_dns nginx_check || { event installation-restore nginx-validation-failed; return 1; }
    else
        nginx_check || { event installation-restore nginx-validation-failed; return 1; }
        allow_activation || return 1
    fi
    for unit in overseas-cache-config.socket overseas-cache-config.service ws-fanout.service overseas-cache-admin.service overseas-cache-diagnostics.service; do
        if [[ -f $directory/$unit.active ]]; then
            systemctl reset-failed "$unit" 2>/dev/null || true
            if [[ $mode == boot ]]; then
                # The restored jobs can depend on this recovery unit.
                systemctl --no-block start "$unit" || status=1
            else
                systemctl start "$unit" || status=1
            fi
        fi
    done
    if [[ $mode == boot ]]; then
        return "$status"
    elif [[ -f $directory/nginx.state && $(< "$directory/nginx.state") == stopped ]]; then
        # Restore the prior service intent and cancel any trial retry.
        systemctl stop nginx || status=1
    else
        nginx_activate || status=1
    fi
    return "$status"
}

record_pending() {
    local directory=$1 temporary digest
    digest=$(snapshot_digest "$directory") || return 1
    printf '%s\n' "$digest" > "$directory/.sha256"
    temporary=$(mktemp -- "$history/.pending.XXXXXX")
    printf '%s %s\n' "$(basename "$directory")" "$digest" > "$temporary"
    # Put the snapshot on disk before making it eligible for recovery.
    sync -f "$history"
    mv -fT -- "$temporary" "$journal"
    sync -f "$history"
}
finish_pending() {
    # Persist state across /etc, /opt and /var before removing the marker.
    sync -f "$etc" /etc/nginx/conf.d /etc/nginx/sites-available /etc/nginx/sites-enabled \
        /etc/systemd/system /etc/logrotate.d /opt /var/lib "$history" || return 1
    rm -f -- "$journal" || return 1
    sync -f "$history"
}
recover_install() {
    local mode=$1 snapshot_name digest extra
    IFS=' ' read -r snapshot_name digest extra < "$journal" || die 'cannot read pending installation snapshot'
    [[ -z $extra ]] || die 'invalid pending installation record'
    [[ $snapshot_name =~ ^(before|pre-rollback|pre-uninstall)\.[A-Za-z0-9]{6}$ ]] ||
        die 'invalid pending installation snapshot name'
    record_recovery_phase restoring || true
    verify_snapshot "$history/$snapshot_name" "$digest" ||
        { event installation-restore snapshot-invalid; die 'pending installation snapshot is missing or damaged'; }
    restore "$history/$snapshot_name" "$mode" || die 'pending installation restore failed'
    finish_pending
    event installation-restore complete
    printf 'Recovered interrupted installation from %s.\n' "$snapshot_name"
}
recover_config() {
    local option=$1 helper=$recovery_dir/config-helper status=0
    [[ -e $etc/backups/pending || -e $etc/backups/pending-start ]] || return 0
    # Online callers can recover directly from a verified package, including
    # on hosts where the persistent gate was never installed or is damaged.
    if [[ $action != recover-before-start && -x $source_dir/bin/config-helper ]]; then
        helper=$source_dir/bin/config-helper
    fi
    [[ -x $helper ]] || die 'recovery configuration helper missing; use recover from a verified release'
    flock -u 9
    "$helper" "$option" || status=$?
    flock -w 85 9 || die 'configuration lock is busy'
    return "$status"
}

if [[ $action == recover-before-start ]]; then
    # A synchronous systemd stop/reload from an ordered startup gate can
    # wait on that very gate. Use explicit online recovery if a service
    # already has a process and needs to be stopped before restoration.
    for unit in nginx.service overseas-cache-admin.service ws-fanout.service overseas-cache-config.service; do
        pid=$(systemctl show --value -p MainPID "$unit") || die "cannot inspect $unit"
        if [[ -n $pid && $pid != 0 ]]; then
            die 'pending recovery blocks service start while managed processes are running; run install-admin.sh recover'
        fi
    done
    if [[ -e $journal ]]; then recover_install boot; fi
    recovering_config=no
    if [[ -e $etc/backups/pending ]]; then
        recovering_config=yes
        record_recovery_phase restoring || true
    fi
    wait_for_recovery_dns recover_config --recover-before-nginx
    if [[ $recovering_config == yes && ! -e $etc/backups/pending && ! -e $journal && ! -e $in_progress ]]; then
        record_recovery_phase recovered || true
    fi
    exit 0
fi

workspace=
snapshot=
rollback_install() {
    local code=$?
    trap - EXIT
    if [[ -n $workspace ]]; then rm -rf -- "$workspace" || true; fi
    if (( code != 0 )) && [[ -n $snapshot && -e $journal ]]; then
        rm -f -- "$in_progress" || true
        if verify_snapshot "$snapshot" '' && restore "$snapshot" online && finish_pending; then
            event installation-rollback complete
            printf 'Install failed. Previous installation restored.\n' >&2
        else
            event installation-rollback pending
            printf 'Install failed. Automatic recovery incomplete. Snapshot %s\n' "$snapshot" >&2
        fi
    fi
    rm -f -- "$in_progress" || true
    exit "$code"
}
trap rollback_install EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

install_recovery_gate() {
    local unit drop_in
    bash -n "$source_dir/scripts/install-admin.sh" || die 'invalid recovery script'
    install -d -m 0755 "$recovery_dir"
    # Bootstrap the compatible recovery binary before publishing its gate,
    # while the managed runtime may still be from an older V2 release.
    install_atomic "$source_dir/bin/config-helper" "$recovery_dir/config-helper" 0755
    install_atomic "$source_dir/scripts/install-admin.sh" "$recovery_dir/install-admin.sh" 0755
    systemd-analyze verify "$source_dir/systemd/v2/overseas-cache-recovery.service" ||
        die 'invalid recovery service'
    install_atomic "$source_dir/systemd/v2/overseas-cache-recovery.service" \
        /etc/systemd/system/overseas-cache-recovery.service 0644
    for unit in nginx.service overseas-cache-admin.service ws-fanout.service; do
        drop_in=/etc/systemd/system/$unit.d
        install -d -m 0755 "$drop_in"
        install_atomic "$source_dir/systemd/v2/recovery.conf" "$drop_in/overseas-cache-recovery.conf" 0644
    done
    systemctl daemon-reload
    systemctl show --value -p Requires nginx.service | grep -qw overseas-cache-recovery.service ||
        die 'Nginx recovery dependency is missing'
    systemctl show --value -p After nginx.service | grep -qw overseas-cache-recovery.service ||
        die 'Nginx recovery ordering is missing'
    sync
}

if [[ $action == install ]]; then
    for bin in overseas-admin ws-fanout config-helper; do
        [[ -x $source_dir/bin/$bin ]] || die 'run from a built V2 release archive (see docs/DEPLOYMENT.md)'
        "$source_dir/bin/$bin" --version >/dev/null || die "binary $bin cannot run on this host"
    done
    printf 'Install phase: validate package and prepare recovery gate. Candidate version: %s\n' "$("$source_dir/bin/overseas-ops" --version)"
    install_recovery_gate
fi
if [[ -e $journal ]]; then recover_install online; fi
rm -f -- "$in_progress"
if systemctl is-active --quiet nginx; then
    recover_config --recover
else
    # Keep the online stop callback even while Nginx is activating or retrying.
    recover_config --recover-without-reload
fi
if [[ $action == recover ]]; then exit 0; fi

if [[ $action == rollback || $action == uninstall ]]; then
    original=$(realpath -e -- "$history/original") || die 'no pre-V2 installation snapshot'
    [[ $(dirname "$original") == "$history" ]] && verify_snapshot "$original" '' ||
        die 'original installation snapshot is missing or damaged'
    snapshot=$(mktemp -d -- "$history/pre-$action.XXXXXX")
    rmdir "$snapshot"
    remember "$snapshot"
    record_pending "$snapshot"
    modern_password=$snapshot$state_password
    if [[ ! -f $modern_password || ! -f $original/etc/systemd/system/overseas-cache-admin.service ]]; then
        modern_password=
    fi
    restore "$original" online || die "could not $action"
    if [[ -n $modern_password ]]; then
        install_atomic "$modern_password" "$etc/admin-password.json" 0600
        systemctl try-restart overseas-cache-admin.service
    fi
    finish_pending
    printf '%s complete; previous V2 snapshot: %s\n' "$action" "$snapshot"
    exit 0
fi

existing=v1
if [[ -x $app/bin/overseas-admin ]]; then
    existing=v2-upgrade
    if [[ -f $app/build.json ]] && cmp -s "$app/build.json" "$source_dir/build.json"; then existing=v2-reinstall; fi
elif [[ ! -f $site && ! -f $etc/admin.env ]]; then
    existing=fresh
fi
printf 'Install phase: preserve current state (%s).\n' "$existing"
workspace=$(mktemp -d -- "$history/stage.XXXXXX")
snapshot=$(mktemp -d -- "$history/before.XXXXXX")
rmdir "$snapshot"
remember "$snapshot"
record_pending "$snapshot"

for account in overseas-admin overseas-fanout; do
    if ! id "$account" >/dev/null 2>&1; then
        useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$account"
    fi
done
install -d -m 0700 -o overseas-admin -g overseas-admin "$state"
# Set both managed directory modes explicitly. Some install providers
# apply this process's restrictive umask to implicit parents.
install -d -m 0755 "$app" "$app/bin" /var/log/overseas-cache
# On a fresh host the cache parent can be absent. Create it with explicit
# traversal permission for the packaged Nginx worker account.
if [[ ! -d /var/cache/nginx ]]; then
    install -d -m 0750 -o root -g www-data /var/cache/nginx
fi
runuser -u www-data -- test -x /var/cache/nginx || die 'Nginx workers cannot traverse /var/cache/nginx'
install -d -m 0750 -o www-data -g www-data /var/cache/nginx/web_cache
if [[ ! -e /var/log/overseas-cache/traffic.log ]]; then
    install -m 0640 -o www-data -g overseas-admin /dev/null /var/log/overseas-cache/traffic.log
fi
install -m 0600 /dev/null "$workspace/settings"
if [[ -f $etc/settings.conf ]]; then
    cp "$etc/settings.conf" "$workspace/settings"
elif [[ -f $site ]]; then
    read_legacy_renderer_settings "$site" > "$workspace/settings" ||
        die 'old renderer settings could not be migrated'
else
    cp "$source_dir/nginx/settings.conf.example" "$workspace/settings"
fi

old_host() {
    awk -v wanted="$2" '
      $1=="upstream" && $2==wanted { inside=1; next }
      inside && $1=="server" { sub(/:443;$/, "", $2); print $2; exit }
      inside && $1=="}" { exit }
    ' "$1"
}
valid_host() { [[ $1 =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$ && ${#1} -le 253 ]]; }
template=$source_dir/nginx/conf.d/proxy-cache.conf
cp "$template" "$workspace/upstream"
if [[ -f $upstream ]]; then
    old_origin=$(old_host "$upstream" webcoder_origin)
    old_cdn=$(old_host "$upstream" webcoder_cdn)
    valid_host "$old_origin" && valid_host "$old_cdn" || die 'cannot preserve the current upstream hosts'
    # Replace only the managed server and map entries, independently of equal hosts.
    awk -v origin="$old_origin" -v cdn="$old_cdn" '
      /^upstream webcoder_origin / || /^map \$host \$overseas_origin_host / { h=origin }
      /^upstream webcoder_cdn / || /^map \$host \$overseas_cdn_host / { h=cdn }
      h!="" && $1=="server" { print "    server "h":443;"; next }
      h!="" && $1=="default" { print "    default "h";"; next }
      /^}/ { h="" }
      { print }
    ' "$template" > "$workspace/upstream"
fi

printf 'Install phase: stage the managed binaries and configuration.\n'
stop_v2
for bin in overseas-admin ws-fanout config-helper overseas-ops; do
    install_atomic "$source_dir/bin/$bin" "$app/bin/$bin" 0755
done
install_atomic "$source_dir/build.json" "$app/build.json" 0644
if [[ ! -f $state/admin-password.json ]]; then
    if [[ -f $etc/admin-password.json ]]; then
        install -m 0600 -o overseas-admin -g overseas-admin "$etc/admin-password.json" "$state/admin-password.json"
    else
        legacy_user=
        legacy_password=
        if [[ -f $etc/admin.env ]]; then
            legacy_user=$(sed -n 's/^OVERSEAS_ADMIN_USER=//p' "$etc/admin.env")
            legacy_password=$(sed -n 's/^OVERSEAS_ADMIN_PASSWORD=//p' "$etc/admin.env")
        fi
        if [[ -z $legacy_password ]]; then
            [[ -t 0 ]] || die 'new installation requires a password on stdin from a TTY, or a preinitialized V1 password file'
            read -r -s -p 'Admin password (12–256 characters): ' legacy_password
            printf '\n'
            read -r -s -p 'Confirm Admin password: ' confirmation
            printf '\n'
            [[ $legacy_password == "$confirmation" ]] || die 'passwords differ'
            unset confirmation
        fi
        printf '%s' "$legacy_password" | runuser -u overseas-admin -- "$app/bin/overseas-admin" \
            --init-password-file "$state/admin-password.json" --username "${legacy_user:-admin}"
        unset legacy_password
    fi
fi
check_local_admin=0
if [[ ! -f $etc/admin-v2.env ]]; then
    check_local_admin=1
    networks=
    if [[ -f $etc/admin.env ]]; then
        networks=$(sed -n 's/^OVERSEAS_ADMIN_ALLOWED_NETWORKS=//p' "$etc/admin.env")
    fi
    if [[ $existing == fresh ]]; then
        if ! "$app/bin/overseas-ops" management-env "$choice" > "$workspace/env"; then
            [[ $choice == auto ]] || die 'selected management interface is unavailable or ambiguous'
            choice=loopback
            if [[ -t 0 ]]; then
                "$app/bin/overseas-ops" management-candidates
                read -r -p 'Private management interface (Enter keeps loopback): ' choice
                choice=${choice:-loopback}
            fi
            "$app/bin/overseas-ops" management-env "$choice" > "$workspace/env" ||
                die 'selected management interface is unavailable or ambiguous'
        fi
    else
        {
            printf 'OVERSEAS_ADMIN_HOST=127.0.0.1\n'
            # Preserve the V1 management ACL without adding direct LAN access.
            if [[ $networks =~ ^[a-fA-F0-9.:/,[:space:]]+$ ]]; then
                printf 'OVERSEAS_ADMIN_ALLOWED_NETWORKS=%s,127.0.0.1/32\n' "$networks"
            fi
        } > "$workspace/env"
    fi
    install_atomic "$workspace/env" "$etc/admin-v2.env" 0600
fi
install_atomic "$workspace/settings" "$etc/settings.conf" 0600
install_atomic "$workspace/upstream" "$upstream" 0644
install_atomic "$source_dir/nginx/sites-available/overseas-cache" "$site" 0644
ln -sfn "$site" "$enabled"
for unit in "${units[@]}"; do
    install_atomic "$source_dir/systemd/v2/$unit" "/etc/systemd/system/$unit" 0644
done
install_atomic "$source_dir/systemd/v2/nginx-startup.conf" "$nginx_startup" 0644
install_atomic "$source_dir/systemd/v2/overseas-cache-nginx-check.service" \
    /etc/systemd/system/overseas-cache-nginx-check.service 0644

cat > "$workspace/logrotate" <<'EOF'
/var/log/overseas-cache/traffic.log {
    daily
    rotate 7
    maxsize 20M
    missingok
    notifempty
    compress
    delaycompress
    create 0640 www-data overseas-admin
    postrotate
        /usr/bin/systemctl kill -s USR1 --kill-who=main nginx.service >/dev/null 2>&1 || true
    endscript
}
EOF
install_atomic "$workspace/logrotate" /etc/logrotate.d/overseas-cache-v2 0644
systemctl daemon-reload
nginx_check || die 'Nginx validation failed before service activation'
printf 'Install phase: trial service activation and health checks.\n'
allow_activation
systemctl reset-failed ws-fanout.service overseas-cache-admin.service 2>/dev/null || true
systemctl enable --now ws-fanout.service overseas-cache-config.socket overseas-cache-admin.service overseas-cache-diagnostics.service >/dev/null
nginx_activate || die 'Nginx validation or activation failed'
for service in ws-fanout.service overseas-cache-config.socket overseas-cache-admin.service overseas-cache-diagnostics.service; do
    systemctl is-active --quiet "$service" || die "unit failed to start: $service"
done
"$app/bin/overseas-ops" management-health || { event management-binding no-owned-endpoint; die 'Admin listener is not ready'; }
if command -v curl >/dev/null; then
    curl --noproxy '*' --fail --silent --show-error --retry 5 --retry-connrefused \
        --max-time 2 http://127.0.0.1:3001/healthz >/dev/null
    if (( check_local_admin )); then
        curl --noproxy '*' --fail --silent --show-error --retry 5 --retry-connrefused \
            --max-time 2 http://127.0.0.1:23000/login >/dev/null
    fi
fi
if [[ ! -e $history/original ]]; then ln -s -- "$(basename "$snapshot")" "$history/original"; fi
finish_pending
printf 'V2 installed (%s).\n' "$("$app/bin/overseas-ops" --version)"
"$app/bin/overseas-ops" management-summary || printf 'Review the current management listener configuration.\n'
username=$(runuser -u overseas-admin -- "$app/bin/overseas-admin" --username-from-record "$state_password" 2>&1) || username='see existing Admin configuration'
printf 'Admin username: %s\n' "$username"
printf 'Read-only health report: %s/bin/overseas-ops doctor\n' "$app"
