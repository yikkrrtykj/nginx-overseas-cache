#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID == 0 && $(hostname) == overseas-qualification && $(dpkg --print-architecture) == amd64 ]]
. /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]]
cd /home/qualification

tmp=$(mktemp -d)
chmod 0700 "$tmp"
cfg=/etc/nginx/overseas-cache
install_state=/var/lib/overseas-cache-installer
package=/home/qualification/package
password=/home/qualification/lab-password
base=http://127.0.0.1:23000
origin=/etc/systemd/system/qual-boot-origin.service.d
cp /etc/hosts "$tmp/hosts"
cp /etc/nsswitch.conf "$tmp/nsswitch"
cp "$cfg/settings.conf" "$tmp/settings"
cp "$cfg/admin-v2.env" "$tmp/admin-env"
websocket_pid=
cleanup() {
    local code=$?
    trap - EXIT
    if [[ -n $websocket_pid ]]; then kill "$websocket_pid" 2>/dev/null || true; fi
    cp "$tmp/hosts" /etc/hosts
    cp "$tmp/nsswitch" /etc/nsswitch.conf
    rm -f -- "$origin/rc4-b13.conf"
    systemctl daemon-reload
    systemctl restart qual-boot-origin.service || true
    rm -rf -- "$tmp"
    exit "$code"
}
trap cleanup EXIT

wait_for() {
    local deadline=$((SECONDS+$1))
    shift
    until "$@"; do
        (( SECONDS < deadline )) || return 1
        sleep 0.2
    done
}
mono_ms() { awk '{printf "%.0f\n", $1*1000}' /proc/uptime; }
nginx_read() {
    curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:23333/render |
        grep -F 'qualified HTTPS sample' >/dev/null
}
diag_time() {
    jq -er '.generatedAt' /run/overseas-cache-diagnostics/status.json
}
admin_read() {
    if ! curl --noproxy '*' -fsS --max-time 1 -b "$tmp/cookie" "$base/api/v2/diagnostics" |
        jq -e '.ok and .diagnostics.schemaVersion == 2' >/dev/null; then
        printf '{"username":"admin","password":"%s"}' "$(cat "$password")" |
            curl --noproxy '*' -fsS --max-time 1 -c "$tmp/cookie" -H "Origin: $base" \
                -H 'Content-Type: application/json' --data @- "$base/api/v2/login" |
            jq -e '.ok' >/dev/null || return 1
        curl --noproxy '*' -fsS --max-time 1 -b "$tmp/cookie" "$base/api/v2/diagnostics" |
            jq -e '.ok and .diagnostics.schemaVersion == 2' >/dev/null
    fi
}
show_resources() {
    systemctl show nginx ws-fanout overseas-cache-admin overseas-cache-diagnostics \
        -p Id -p NRestarts -p CPUUsageNSec -p MemoryCurrent -p TasksCurrent -p ExecMainStartTimestampMonotonic
}
log_phase() { printf 'B13 scenario=%s phase=%s monotonic_ms=%s utc=%s\n' "$1" "$2" "$(mono_ms)" "$(date --utc --iso-8601=ns)"; }
verify_cleared() {
    test ! -e "$install_state/pending-install"
    test ! -e "$cfg/backups/pending"
    test ! -e "$cfg/backups/pending-start"
    cmp "$tmp/settings" "$cfg/settings.conf"
    cmp "$tmp/admin-env" "$cfg/admin-v2.env"
}

python3 -m venv "$tmp/python"
"$tmp/python/bin/python" -m pip --disable-pip-version-check install -r v1/ws-fanout/requirements.txt
install -d "$origin"
cat > "$origin/rc4-b13.conf" <<EOF
[Service]
ExecStart=
ExecStart=$tmp/python/bin/python /home/qualification/rc4-restart-origin.py /etc/qual-boot/ca.crt /etc/qual-boot/key
EOF
systemctl daemon-reload
systemctl restart qual-boot-origin.service
wait_for 15 nginx_read
systemctl daemon-reexec
systemctl show nginx -p Restart -p RestartUSec -p StartLimitIntervalUSec
[[ $(systemctl show nginx -p Restart --value) == on-failure ]]
[[ $(systemctl show nginx -p RestartUSec --value) == 10s ]]
[[ $(systemctl show nginx -p StartLimitIntervalUSec --value) == 0 ]]
wait_for 15 diag_time

for scenario in clean-long config-pending install-pending; do
    began=$(date +%s)
    prior=$(diag_time)
    "$tmp/python/bin/python" rc4-restart-clients.py "$tmp/$scenario" &
    websocket_pid=$!
    wait_for 20 test -s "$tmp/$scenario-before"
    cat "$tmp/$scenario-before"
    log_phase "$scenario" initial-frames
    show_resources

    case $scenario in
        config-pending)
            bash guest.sh pending-config
            test -s "$cfg/backups/pending"
            ;;
        install-pending)
            mkdir "$tmp/hook"
            cat > "$tmp/hook/systemctl" <<'HOOK'
#!/usr/bin/env bash
if [[ $1 == daemon-reload && -s /var/lib/overseas-cache-installer/pending-install ]]; then
    sync
    kill -KILL "$PPID"
    exit 137
fi
exec /usr/bin/systemctl "$@"
HOOK
            chmod 0755 "$tmp/hook/systemctl"
            code=0
            PATH="$tmp/hook:$PATH" bash "$package/scripts/install-admin.sh" || code=$?
            [[ $code == 137 && -s $install_state/pending-install ]]
            ;;
    esac

    # Keep SSH reachable while the application lookup uses only the
    # controllable fixture hosts file. The real resolver units restart too.
    sed -i -E 's/^hosts:.*/hosts: files/' /etc/nsswitch.conf
    sed -E '/webcoder(cdn)?[.]atum[.]live/d' "$tmp/hosts" > /etc/hosts
    if getent ahostsv4 webcoder.atum.live || getent ahostsv4 webcodercdn.atum.live; then exit 1; fi
    log_phase "$scenario" batch-request
    systemctl --no-block restart nginx.service overseas-cache-admin.service ws-fanout.service \
        overseas-cache-diagnostics.service systemd-networkd.service systemd-resolved.service
    fail_pattern='host not found in upstream'
    if [[ $scenario != clean-long ]]; then fail_pattern='result=waiting-for-upstream-dns'; fi
    journal_match() {
        journalctl -b --since "@$began" -u nginx.service -u overseas-cache-recovery.service \
            --no-pager --grep "$fail_pattern" -n 6 -o cat | awk 'NF {seen=1} END {exit !seen}'
    }
    wait_for 40 journal_match
    if [[ $scenario == clean-long ]]; then
        # Prove several retries with the resolver still unavailable.
        before=$(systemctl show nginx.service -p NRestarts --value)
        repeat_failure() { [[ $(systemctl show nginx.service -p NRestarts --value) -ge $((before + 3)) ]]; }
        wait_for 38 repeat_failure
        wait_for 10 admin_read
        [[ $(diag_time) != "$prior" ]]
        log_phase "$scenario" admin-api-during-outage
    fi
    if nginx_read; then exit 1; fi
    show_resources
    cp "$tmp/hosts" /etc/hosts
    getent ahostsv4 webcoder.atum.live >/dev/null
    getent ahostsv4 webcodercdn.atum.live >/dev/null
    dns_at=$(mono_ms)
    log_phase "$scenario" dns-restored

    wait_for 30 nginx_read
    nginx_at=$(mono_ms)
    printf 'B13 scenario=%s nginx_service_restore_ms=%s\n' "$scenario" "$((nginx_at-dns_at))"
    (( nginx_at - dns_at <= 30000 ))
    wait_for 20 admin_read
    log_phase "$scenario" authenticated-admin
    wait_for 30 test -s "$tmp/$scenario-after"
    cat "$tmp/$scenario-after"
    log_phase "$scenario" all-clients-application-frame
    wait "$websocket_pid"
    websocket_pid=
    verify_cleared
    [[ $(diag_time) != "$prior" ]]
    show_resources
    journalctl -b --since "@$began" --no-pager -o short-monotonic -n 140 \
        -u nginx -u overseas-cache-admin -u ws-fanout -u overseas-cache-diagnostics \
        -u systemd-networkd -u systemd-resolved -u overseas-cache-recovery
done

systemctl stop nginx.service
systemctl daemon-reload
systemctl daemon-reexec
systemctl restart systemd-resolved.service
sleep 12
[[ $(systemctl show nginx.service -p ActiveState --value) == inactive ]]
if nginx_read; then exit 1; fi
wait_for 10 admin_read
log_phase manual-stop stayed-inactive
systemctl start nginx.service
wait_for 15 nginx_read
echo 'B13 PASS batch restart, bounded retry, validated transactions, Admin and 64 WSS clients'
