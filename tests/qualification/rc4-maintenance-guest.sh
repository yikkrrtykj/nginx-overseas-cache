#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID == 0 && $(hostname) == overseas-qualification ]]
dropin=/etc/apt/apt.conf.d/99zz-overseas-qualification
override=/run/systemd/system/apt-daily-upgrade.service.d/99-overseas-qualification.conf
ops=/opt/overseas-cache-v2/bin/overseas-ops
tmp=$(mktemp -d)
had_timer=$(systemctl show --value -p ActiveState apt-daily-upgrade.timer)
lock_pid=
created_reboot=no
[[ ! -e $dropin && ! -e $override ]]
cleanup() {
    local code=$?
    trap - EXIT
    if [[ -n $lock_pid ]]; then kill "$lock_pid" 2>/dev/null || true; fi
    rm -f -- "$dropin" "$override"
    if [[ $created_reboot == yes ]]; then rm -f /run/reboot-required; fi
    systemctl daemon-reload
    if [[ $had_timer != active ]]; then systemctl stop apt-daily-upgrade.timer; fi
    rm -rf -- "$tmp"
    exit "$code"
}
trap cleanup EXIT
probe() {
    local label=$1 expectation=$2
    "$ops" preflight --installer-prerequisites --json > "$tmp/report"
    jq -e "$expectation" "$tmp/report" >/dev/null
    jq -c --arg label "$label" '{scenario:$label,maintenance,checks:[.checks[]|select(.id|startswith("maintenance."))]}' "$tmp/report"
}
write_policy() {
    printf 'APT::Periodic::Enable "1";\nAPT::Periodic::Unattended-Upgrade "%s";\nUnattended-Upgrade::Automatic-Reboot "%s";\n' "$1" "$2" > "$dropin"
}
install -d "$(dirname "$override")"
systemctl start apt-daily-upgrade.timer
write_policy 1 false
probe enabled '.maintenance.securityUpdates=="enabled" and .maintenance.serviceRestarts=="automatic" and .maintenance.automaticReboot=="false" and any(.checks[]; .id=="maintenance.unattended-upgrade" and .state=="WARN")'
write_policy 1 true
probe automatic-reboot '.maintenance.securityUpdates=="enabled" and .maintenance.automaticReboot=="true"'
write_policy 0 false
probe paused-config '.maintenance.securityUpdates=="paused" and .maintenance.periodicUnattendedUpgrade=="disabled"'
printf '[Service]\nEnvironment=NEEDRESTART_SUSPEND=1\n' > "$override"
systemctl daemon-reload
probe restart-suspended '.maintenance.serviceRestarts=="suspended"'
printf '[Service]\nEnvironment=NEEDRESTART_UI=NeedRestart::UI::Debconf\n' > "$override"
systemctl daemon-reload
probe custom-policy-unknown '.maintenance.serviceRestarts=="unknown"'
rm -f -- "$override"
systemctl daemon-reload
if [[ ! -e /run/reboot-required ]]; then
    printf 'test marker\n' > /run/reboot-required
    created_reboot=yes
fi
probe reboot-pending '.maintenance.rebootRequired=="true"'
systemctl stop apt-daily-upgrade.timer
write_policy 1 false
probe paused-timer '.maintenance.securityUpdates=="paused" and .maintenance.aptUpgradeTimer=="inactive"'

# Wait for concurrent package operations to finish naturally before taking
# an isolated fixture lock. The inspection uses F_GETLK and never takes a lock.
for _ in {1..25}; do
    "$ops" preflight --installer-prerequisites --json > "$tmp/report"
    if jq -e '.maintenance.activity=="idle"' "$tmp/report" >/dev/null; then break; fi
    sleep 1
done
jq -e '.maintenance.activity=="idle"' "$tmp/report" >/dev/null
python3 - "$tmp/lock-ready" <<'PY' &
import fcntl
import pathlib
import sys
import time
with open("/var/lib/dpkg/lock-frontend", "a+") as lock:
    fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    pathlib.Path(sys.argv[1]).touch()
    time.sleep(30)
PY
lock_pid=$!
for _ in {1..50}; do
    [[ ! -e $tmp/lock-ready ]] || break
    sleep 0.1
done
[[ -e $tmp/lock-ready ]]
probe active-apt-lock '.maintenance.activity=="active" and any(.checks[]; .id=="maintenance.apt-active" and .state=="WARN")'
kill "$lock_pid"
wait "$lock_pid" || true
lock_pid=
code=0
"$ops" doctor --json > "$tmp/doctor" || code=$?
[[ $code == 0 || $code == 1 ]]
jq -ec '{scenario:"doctor",schemaVersion,maintenance} | select(.schemaVersion == 1 and .maintenance.securityUpdates=="paused")' "$tmp/doctor"
echo 'B14 PASS effective Ubuntu maintenance policy and read-only activity observation'
