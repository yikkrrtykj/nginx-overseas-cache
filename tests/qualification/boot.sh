#!/usr/bin/env bash
set -Eeuo pipefail
[[ $GITHUB_ACTIONS == true && $RUNNER_ENVIRONMENT == github-hosted ]]
release=$1
case $release in 22.04|24.04|26.04) ;; *) exit 2 ;; esac
scenario=${2:-}
state=${3:-}
case "$scenario:$state" in :|fresh:inactive|fresh:failed|upgrade:inactive|upgrade:failed|upgrade-rc4:inactive) ;; *) exit 2 ;; esac
root=$PWD
ev=$root/artifacts/boot
mkdir -p "$ev"
exec > >(tee "$ev/host.log") 2>&1
git rev-parse HEAD 'HEAD^{tree}' | tee "$ev/source.txt"
tmp=$(mktemp -d)
pid=
cleanup() {
    if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; fi
    if [[ -e $tmp/serial.log ]]; then
        # Do not retain the interactive console or cloud-init credential output.
        grep -E 'Linux version|Cloud-init v|reboot: Restarting' "$tmp/serial.log" > "$ev/boot-console-events.log" || true
    fi
}
trap cleanup EXIT
trap 'printf "Boot lab failed at line %s\n" "$LINENO"' ERR
( cd dist; sha256sum -c SHA256SUMS ) | tee "$ev/checksums.txt"
if [[ -z $scenario ]]; then
    ( cd legacy-dist; sha256sum --check --strict SHA256SUMS ) | tee "$ev/legacy-checksums.txt"
fi
cd "$tmp"
image=ubuntu-$release-server-cloudimg-amd64.img
case "$release" in 22.04) series=jammy;; 24.04) series=noble;; 26.04) series=resolute;; esac
url=https://cloud-images.ubuntu.com/releases/$series/release
for file in SHA256SUMS SHA256SUMS.gpg "$image"; do
    curl --fail --location --silent --show-error --retry 3 --max-time 420 --output "$file" "$url/$file"
done
gpgv --keyring /usr/share/keyrings/ubuntu-cloudimage-keyring.gpg SHA256SUMS.gpg SHA256SUMS
grep -E "[ *]$image$" SHA256SUMS > image.sum
sha256sum -c image.sum
cp image.sum "$ev/ubuntu-image.sha256"
qemu-img create -F qcow2 -b "$image" -f qcow2 lab.qcow2 12G
ssh-keygen -q -N '' -t ed25519 -f guest-key
cat > user-data <<EOF
#cloud-config
users:
  - name: qualification
    lock_passwd: true
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    ssh_authorized_keys:
      - $(cat guest-key.pub)
ssh_pwauth: false
package_update: false
package_upgrade: false
EOF
printf 'instance-id: qualification-%s\nlocal-hostname: overseas-qualification\n' "$release" > meta-data
cloud-localds seed.iso user-data meta-data
accel=tcg
cpu=max
if [[ -e /dev/kvm ]]; then
    sudo chmod a+rw /dev/kvm
    accel=kvm
    cpu=host
fi
echo "QEMU acceleration: $accel"
cp /usr/share/OVMF/OVMF_VARS_4M.fd vars.fd
start_vm() {
qemu-system-x86_64 -machine q35,accel="$accel" -cpu "$cpu" -smp 2 -m 2304 -display none \
    -drive if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd \
    -drive if=pflash,format=raw,file=vars.fd \
    -drive file=lab.qcow2,format=qcow2,if=virtio -drive file=seed.iso,format=raw,media=cdrom \
    -device virtio-net-pci,netdev=net0 -netdev user,id=net0,hostfwd=tcp:127.0.0.1:24231-:22 \
    -serial file:serial.log -monitor none -qmp "unix:$tmp/qmp,server=on,wait=off" > qemu.log 2>&1 &
pid=$!
}
start_vm
opts=(-i "$tmp/guest-key" -o BatchMode=yes -o ConnectTimeout=3 -o ServerAliveInterval=3 -o ServerAliveCountMax=5 -o UserKnownHostsFile="$tmp/known_hosts" -o StrictHostKeyChecking=accept-new)
guest() { ssh "${opts[@]}" -p 24231 qualification@127.0.0.1 "$@"; }
previous=
wait_boot() {
    local id=
    for _ in {1..42}; do
        if ! kill -0 "$pid"; then cat qemu.log; return 1; fi
        id=$(timeout 7s ssh "${opts[@]}" -p 24231 qualification@127.0.0.1 cat /proc/sys/kernel/random/boot_id 2>/dev/null || true)
        if [[ $id =~ ^[0-9a-f-]+$ && $id != "$previous" ]]; then
            previous=$id
            printf '%s %s\n' "$release" "$id" | tee -a "$ev/boot-ids.txt"
            return
        fi
        sleep 3
    done
    echo 'Guest boot did not reach SSH' >&2
    return 1
}
reboot_guest() {
    guest 'sudo systemctl reboot --no-block' || true
    wait_boot
    guest 'sudo cloud-init status --wait' || true
}
power_cycle_guest() {
    guest 'sudo systemctl poweroff --no-block' || true
    for _ in {1..60}; do
        if ! kill -0 "$pid" 2>/dev/null; then
            wait "$pid"
            start_vm
            wait_boot
            return
        fi
        sleep 1
    done
    printf 'Guest did not power off cleanly\n' >&2
    return 1
}
cut_power_guest() {
    printf 'Cutting power to disposable QEMU guest pid=%s boot=%s\n' "$pid" "$previous"
    kill -KILL "$pid"
    wait "$pid" 2>/dev/null || true
    start_vm
    wait_boot
}
wait_boot
guest 'sudo cloud-init status --wait'
bash "$root/tests/qualification/build-baselines.sh" archive-v1 > v1.tar
cp "$root"/dist/nginx-overseas-cache-*-linux-amd64.tar.gz v2.tar.gz
cp "$root/tests/qualification/boot-guest.sh" guest.sh
cp "$root/tests/origin_fixture.py" origin.py
inputs=(v1.tar v2.tar.gz guest.sh origin.py)
if [[ -z $scenario ]]; then
    legacy=nginx-overseas-cache-8eaeb2aa8d8b-linux-amd64
    tar -xOzf "$root/legacy-dist/$legacy.tar.gz" "$legacy/bin/config-helper" > legacy-config-helper
    inputs+=(legacy-config-helper)
fi
if [[ $scenario == upgrade || ( -z $scenario && $release == 22.04 ) ]]; then
    (cd "$root/rc3-dist"; sha256sum --check --strict SHA256SUMS) | tee "$ev/rc3-checksums.txt"
    cp "$root/rc3-dist/nginx-overseas-cache-v2.0.0-rc.3-linux-amd64.tar.gz" rc3.tar.gz
    inputs+=(rc3.tar.gz)
fi
if [[ -z $scenario && $release == 22.04 ]]; then
    (cd "$root/rc2-dist"; sha256sum --check --strict SHA256SUMS) | tee "$ev/rc2-checksums.txt"
    cp "$root/rc2-dist/nginx-overseas-cache-v2.0.0-rc.2-linux-amd64.tar.gz" rc2.tar.gz
    inputs+=(rc2.tar.gz)
    cp "$root/tests/qualification/rc4-network-guest.sh" rc4-network.sh
    cp "$root/tests/qualification/rc4-lan-peer.py" rc4-lan-peer.py
    inputs+=(rc4-network.sh rc4-lan-peer.py)
fi
if [[ $scenario == upgrade-rc4 ]]; then
    cp "$root/rc4.tar.gz" rc4.tar.gz
    cp "$root/tests/qualification/rc5-upgrade-guest.sh" rc5-upgrade-guest.sh
    cp "$root/tests/qualification/rc5-upgrade-client.py" rc5-upgrade-client.py
    cp "$root/tests/qualification/rc5-upgrade-origin.py" rc5-upgrade-origin.py
    inputs+=(rc4.tar.gz rc5-upgrade-guest.sh rc5-upgrade-client.py rc5-upgrade-origin.py)
fi
scp "${opts[@]}" -P 24231 "${inputs[@]}" qualification@127.0.0.1:
run() {
    local label=${2:-$1}
    printf 'Guest %s stage %s\n' "$release" "$label"
    timeout --kill-after=8s 360s ssh "${opts[@]}" -p 24231 qualification@127.0.0.1 \
        "sudo bash /home/qualification/guest.sh $1" 2>&1 | tee "$ev/$label.log"
}
run prepare
run origin
if [[ -n $scenario ]]; then
    if [[ $release == 22.04 ]]; then run jammy-preparation; fi
    if [[ $scenario == upgrade-rc4 ]]; then
        run rc5-from-rc4
    else
        run "a05-$scenario-$state"
    fi
    exit 0
fi
if [[ $release == 22.04 ]]; then
    run jammy-preparation
    run fresh-lan
    reboot_guest
    run fresh-lan-reboot
    run fresh-lan-uninstall
fi
run provision
reboot_guest
run normal-reboot || normal_failed=1
run stage-https
reboot_guest
run verify-https-reboot
run pending-config
reboot_guest
run check-pending-config
run legacy-pending-config
reboot_guest
run check-legacy-pending-config
run interrupt-install
run pause-recovery
python3 - "$tmp/qmp" <<'QMP'
import json
import socket
import sys

with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
    peer.settimeout(8)
    peer.connect(sys.argv[1])
    with peer.makefile("rb") as replies:
        if "QMP" not in json.loads(replies.readline()):
            raise RuntimeError("invalid QMP greeting")
        for command in ("qmp_capabilities", "system_reset"):
            peer.sendall((json.dumps({"execute": command}) + "\r\n").encode())
            for line in replies:
                reply = json.loads(line)
                if "event" in reply:
                    continue
                if "return" not in reply:
                    raise RuntimeError("QMP command failed: " + command)
                break
            else:
                raise RuntimeError("QMP ended before replying")
print("Hard reset confirmed while the guest held the restoration lock")
QMP
wait_boot
run check-interrupt after-reset-during-recovery
run committed-rollback
reboot_guest
run check-interrupt after-rollback-reboot
if [[ $release == 22.04 ]]; then
    run rc2-upgrade
    run rc4-prepare-rc3
    power_cycle_guest
    run rc4-reproduce-rc3-and-upgrade
    run rc4-stage-cold-start
    power_cycle_guest
    run rc4-verify-cold-start
    run rc4-management
    run rc4-offline-lan
    run rc4-management-boundaries
    run rc4-stage-cold-dhcp
    power_cycle_guest
    run rc4-verify-cold-dhcp
    run rc4-config-service-intent
    run rc4-online-start-recovery
    run rc4-stage-interrupted-install
    cut_power_guest
    run rc4-recover-install-dns
    run rc4-stage-interrupted-config
    cut_power_guest
    run rc4-recover-config-dns
    run rc4-cleanup
    run rc4-cleanup rc4-cleanup-repeat
fi
run committed-uninstall
reboot_guest
run check-interrupt after-uninstall-reboot
[[ ${normal_failed:-0} == 0 ]]
