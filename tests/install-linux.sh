#!/usr/bin/env bash
set -Eeuo pipefail
# This test modifies services and host name resolution on a disposable runner.
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]] ||
    { echo 'Use a GitHub-hosted Linux runner for the installation test' >&2; exit 2; }
# The disposable GitHub image preinstalls tools under a writable /opt.
sudo chown root:root /opt
sudo chmod go-w /opt
root=$(pwd)
mkdir -p artifacts/install
exec > >(tee artifacts/install/install.log) 2>&1
tmp=$(mktemp -d)
cleanup() {
    sudo systemctl stop v2-fixture-origin.service 2>/dev/null || true
    rm -rf -- "$tmp"
}
trap cleanup EXIT
diagnostics() {
    local at=$1
    printf 'Installation fixture failed at line %s\n' "$at"
    sudo journalctl -u nginx -u overseas-cache-recovery -u overseas-cache-config -u overseas-cache-admin --no-pager -n 50 || true
    sudo journalctl -k --no-pager -n 20 --grep 'apparmor="DENIED"' || true
    sudo tail -n 15 /var/log/overseas-cache/traffic.log || true
    sudo namei -l /var/cache/nginx/web_cache || true
}
trap 'diagnostics "$LINENO"' ERR
tar -xzf "$(find dist -maxdepth 1 -name '*-linux-amd64.tar.gz' -print -quit)" -C "$tmp"
package=$(find "$tmp" -maxdepth 1 -type d -name 'nginx-overseas-cache-*' -print -quit)
[[ -x $package/bin/overseas-admin ]]
package_version=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$package/build.json")
bash scripts/verify-release.sh "$package_version"
origin=93.184.215.254
sudo ip addr add "$origin/32" dev lo
printf '%s webcoder.atum.live webcodercdn.atum.live origin-v2.example cdn-v2.example\n' "$origin" | sudo tee -a /etc/hosts >/dev/null
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=webcoder.atum.live \
    -addext 'subjectAltName=DNS:webcoder.atum.live,DNS:webcodercdn.atum.live,DNS:origin-v2.example,DNS:cdn-v2.example' \
    -keyout "$tmp/key.pem" -out "$tmp/cert.pem" >/dev/null 2>&1
sudo systemd-run --unit v2-fixture-origin /usr/bin/python3 "$root/tests/origin_fixture.py" "$tmp/cert.pem" "$tmp/key.pem"
sudo systemctl enable --now nginx
# Reproduce a failed unit with a valid committed configuration. Remove the
# temporary fault before installation so a successful start is possible.
sudo systemctl stop nginx
sudo install -d /run/systemd/system/nginx.service.d
printf '[Service]\nExecStartPre=/bin/false\n' | sudo tee /run/systemd/system/nginx.service.d/qualification-failure.conf >/dev/null
sudo systemctl daemon-reload
if sudo systemctl start nginx; then echo 'The failed-service fixture unexpectedly started Nginx' >&2; exit 1; fi
sudo rm /run/systemd/system/nginx.service.d/qualification-failure.conf
sudo systemctl daemon-reload
[[ $(systemctl show -p ActiveState --value nginx.service) == failed ]]

install() { sudo bash "$package/scripts/install-admin.sh" "$@"; }
admin=127.0.0.1:23000
relay=127.0.0.1:3001
data=127.0.0.1:23333
curl_local() { curl --noproxy '*' --fail --silent --show-error --max-time 20 "$@"; }
password='Isolated installation password'
legacy_password='Isolated legacy credential'
initialize() {
    sudo mkdir -p /etc/nginx/overseas-cache
    printf '%s' "$1" | sudo "$package/bin/overseas-admin" --init-password-file /etc/nginx/overseas-cache/admin-password.json
}
login() {
    local value=$1 destination=${2:-$admin}
    curl_local --interface "${destination%:*}" -c "$tmp/cookies" \
        -H "Origin: http://$destination" -H 'Content-Type: application/json' \
        --data "{\"username\":\"admin\",\"password\":\"$value\"}" "http://$destination/api/login" >/dev/null
}
check_services() {
    for service in overseas-cache-admin.service ws-fanout.service nginx.service; do
        systemctl is-active --quiet "$service"
    done
    curl_local --retry 8 --retry-connrefused --retry-delay 1 "http://$relay/healthz"
    curl_local --retry 8 --retry-connrefused --retry-delay 1 "http://$admin/healthz"
}
cache_status() {
    curl_local --write-out "\\nfixture cache request %{url_effective}: HTTP %{http_code}\\n" -D - -o /dev/null "$@" | awk 'tolower($1)=="x-cache-status:" {gsub("\r","",$2); print $2} /^fixture cache request/ { print > "/dev/stderr" }'
}

initialize "$password"
install
check_services
login "$password"
echo 'PASS fresh install starts previously failed Nginx'

# The extra links represent a management NIC and an untrusted routed source.
# The hosted runner's own address, default route and SSH connectivity stay intact.
sudo ip netns add rc3-admin-peer
sudo ip link add rc3-admin type veth peer name rc3-peer
sudo ip link set rc3-peer netns rc3-admin-peer
sudo ip addr add 172.31.200.1/24 dev rc3-admin
sudo ip addr add 172.31.201.1/24 dev rc3-admin
sudo ip link set rc3-admin up
sudo ip -n rc3-admin-peer addr add 172.31.200.2/24 dev rc3-peer
sudo ip -n rc3-admin-peer addr add 172.31.201.2/24 dev rc3-peer
sudo ip -n rc3-admin-peer link set rc3-peer up
ops=/opt/overseas-cache-v2/bin/overseas-ops
env_file=/etc/nginx/overseas-cache/admin-v2.env
if sudo "$ops" management-env auto >/dev/null; then
    echo 'Automatic selection opened an ambiguous host' >&2; exit 1
fi
# Isolate one candidate address on the management interface and reach it from
# the second subnet through a distinct route and source.
sudo ip addr del 172.31.201.1/24 dev rc3-admin
sudo ip route add 172.31.201.2/32 dev rc3-admin
sudo cp "$env_file" "$tmp/original-admin.env"
sudo "$ops" management-env rc3-admin | sudo tee "$env_file" >/dev/null
sudo systemd-run --unit rc3-conflicting-admin-port --quiet /usr/bin/python3 -c \
    'import socket,time;s=socket.socket();s.bind(("172.31.200.1",23000));s.listen();time.sleep(60)'
for _ in {1..15}; do
    if sudo ss -4 -ltnp 'sport = :23000' | grep -F '172.31.200.1:23000' | grep -F python3 >/dev/null; then break; fi
    sleep 0.2
done
sudo ss -4 -ltnp 'sport = :23000' | grep -F '172.31.200.1:23000' | grep -F python3 >/dev/null
sudo systemctl restart overseas-cache-admin
check_services
login "$password"
sudo "$ops" management-summary > artifacts/install/management-conflict-summary.txt
grep -Fx 'Management URL: http://127.0.0.1:23000/' artifacts/install/management-conflict-summary.txt
grep -F 'Management LAN: unavailable;' artifacts/install/management-conflict-summary.txt
sudo journalctl -u overseas-cache-admin.service --no-pager --grep 'event=management-binding scope=lan reason=port-in-use effective=unavailable'
sudo "$ops" doctor --json | jq -e 'any(.checks[]; .id=="management-listener" and .state=="WARN")'
sudo systemctl stop rc3-conflicting-admin-port.service
peer_curl() {
    sudo ip netns exec rc3-admin-peer curl --noproxy '*' -sS --max-time 2 "$@"
}
management=172.31.200.1
peer_curl --fail --retry 6 --retry-connrefused --retry-delay 1 "http://$management:23000/login" >/dev/null
sudo "$ops" management-summary | grep -Fx "Management URL: http://$management:23000/"
[[ $(peer_curl --interface 172.31.201.2 -o /dev/null -w '%{http_code}' "http://$management:23000/login") == 403 ]]
login "$password"
sudo systemctl stop overseas-cache-admin
sudo systemd-run --unit rc4-conflicting-loopback --quiet /usr/bin/python3 -c \
    'import socket,time;s=socket.socket();s.bind(("127.0.0.1",23000));s.listen();time.sleep(60)'
for _ in {1..15}; do
    if sudo ss -4 -ltnp 'sport = :23000' | grep -F '127.0.0.1:23000' | grep -F python3 >/dev/null; then break; fi
    sleep 0.2
done
sudo ss -4 -ltnp 'sport = :23000' | grep -F '127.0.0.1:23000' | grep -F python3 >/dev/null
sudo systemctl start overseas-cache-admin
peer_curl --fail --retry 6 --retry-connrefused --retry-delay 1 "http://$management:23000/login" >/dev/null
sudo "$ops" management-summary | grep -Fx "Management URL: http://$management:23000/"
sudo "$ops" doctor --json | jq -e 'any(.checks[]; .id=="management-loopback" and .state=="WARN")'
systemctl is-active --quiet rc4-conflicting-loopback.service
sudo systemctl stop rc4-conflicting-loopback.service
curl_local --retry 6 --retry-connrefused --retry-delay 1 "http://$admin/healthz" >/dev/null
sudo ip addr del 172.31.200.1/24 dev rc3-admin
sudo ip addr add 172.31.200.3/24 dev rc3-admin
peer_curl --fail --retry 6 --retry-connrefused --retry-delay 1 "http://172.31.200.3:23000/login" >/dev/null
sudo ip addr del 172.31.200.3/24 dev rc3-admin
sudo ip addr add 172.31.201.1/24 dev rc3-admin
sleep 3
if peer_curl --fail "http://172.31.201.1:23000/login" >/dev/null 2>&1; then
    echo 'Management accepted an address outside the pinned subnet' >&2; exit 1
fi
login "$password"
sudo cp "$tmp/original-admin.env" "$env_file"
sudo systemctl restart overseas-cache-admin
sudo ip netns delete rc3-admin-peer
check_services
login "$password"
echo 'PASS trusted peer, routed deny, ambiguous selection, same-subnet lease change and fallback on subnet change'
# Delay only the fixed systemctl command inside the sampler sandbox.
# The host's systemctl executable and the configuration helper are unaffected.
sampler=overseas-cache-diagnostics.service
sample=/run/overseas-cache-diagnostics/status.json
shim=/run/rc3-qualification-systemctl
dropin=/etc/systemd/system/$sampler.d/rc3-slow-query.conf
for _ in {1..20}; do
    if sudo jq -e 'any(.services[]?; .id == "nginx" and .state == "PASS")' "$sample" >/dev/null 2>&1; then break; fi
    sleep 1
done
# Cross-UID executable inspection needs privileges deliberately absent from this unit.
sudo jq -e '
    .services as $services |
    all("admin", "fanout"; . as $id |
        $services | any(.id == $id and .active == "active" and .state == "WARN"
            and .executableIdentity == "UNKNOWN" and (has("runningMatchesDisk") | not)))
' "$sample" > artifacts/install/diagnostics-executable-identity.json
observed=$(sudo jq -er '.services[] | select(.id == "nginx" and .state=="PASS") | .observedAt' "$sample")
sudo install -d -m 0755 "$shim" "$(dirname -- "$dropin")"
sudo install -m 0755 /usr/bin/systemctl "$shim/systemctl-real"
cat <<'SHIM' | sudo tee "$shim/systemctl" >/dev/null
#!/bin/bash
if [[ ${1:-} == --no-pager && ${2:-} == show && ${4:-} == Id ]]; then exec /usr/bin/sleep 7; fi
exec /run/rc3-qualification-systemctl/systemctl-real "$@"
SHIM
sudo chmod 0755 "$shim/systemctl"
printf '[Service]\nBindReadOnlyPaths=%s/systemctl:/usr/bin/systemctl\n' "$shim" | sudo tee "$dropin" >/dev/null
sudo systemctl daemon-reload
sudo systemctl restart "$sampler"
sleep 23
sudo jq -e --arg observed "$observed" '
    any(.services[]?; .id=="nginx" and .state=="PASS" and .observedAt==$observed and .sampleFailed==true)
    and .cacheAt > $observed
' "$sample" > artifacts/install/diagnostics-timeout-check.json
sudo rm -f "$dropin"
sudo systemctl daemon-reload
sudo systemctl restart "$sampler"
for _ in {1..20}; do
    if sudo jq -e --arg observed "$observed" '
        any(.services[]?; .id=="nginx" and .state=="PASS" and .observedAt > $observed and .sampleFailed!=true)
    ' "$sample" >/dev/null 2>&1; then break; fi
    sleep 1
done
sudo jq -e --arg observed "$observed" '
    any(.services[]?; .id=="nginx" and .state=="PASS" and .observedAt > $observed and .sampleFailed!=true)
' "$sample" > artifacts/install/diagnostics-recovery-check.json
systemctl show "$sampler" -p CPUUsageNSec -p MemoryCurrent -p MemoryMax -p CPUQuotaPerSecUSec \
    > artifacts/install/diagnostics-resource-budget.txt
echo 'PASS repeated service-query timeouts retained previous evidence, cache continued, sampler recovered'
# The upstream fixture is deliberately untrusted until its CA is installed.
[[ $(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' "http://$data/render") == 502 ]]
sudo install -m 0644 "$tmp/cert.pem" /usr/local/share/ca-certificates/overseas-fixture.crt
sudo update-ca-certificates
sudo systemctl reload nginx
for _ in {1..20}; do
    if [[ $(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' "http://$data/render") == 200 ]]; then break; fi
    sleep 0.2
done
first=$(curl_local "http://$data/render")
second=$(curl_local "http://$data/render")
[[ $first != "$second" ]]
if [[ $(cache_status "http://$data/templates/sample.woff2") != MISS ]]; then
    diagnostics "$LINENO"
    # Only a failed hosted fixture enables the raw error log for one
    # synthetic, credential-free cache request.
    sudo sed -i 's@error_log /dev/null crit;@error_log /var/log/nginx/overseas-fixture-error.log error;@' \
        /etc/nginx/sites-available/overseas-cache
    sudo systemctl reload nginx
    for _ in {1..5}; do curl -sS --noproxy '*' -o /dev/null "http://$data/templates/sample.woff2"; sleep 0.2; done
    sudo tail -n 15 /var/log/nginx/overseas-fixture-error.log || true
    exit 1
fi
[[ $(cache_status "http://$data/templates/sample.woff2") == HIT ]]
[[ $(cache_status -H 'Cookie: fixture=personal' "http://$data/templates/sample.woff2") == BYPASS ]]
[[ $(cache_status -H 'Authorization: Bearer fixture' "http://$data/templates/sample.woff2") == BYPASS ]]
[[ $(cache_status "http://$data/templates/private.woff2") == MISS ]]
[[ $(cache_status "http://$data/templates/private.woff2") == MISS ]]
[[ $(cache_status "http://$data/templates-auth/fixture/synthetic-path-key/static/js/main.1234abcd.js") == MISS ]]
[[ $(cache_status "http://$data/templates-auth/fixture/synthetic-path-key/static/js/main.1234abcd.js") == HIT ]]
[[ -z $(cache_status "http://$data/templates-auth/fixture/synthetic-path-key/static/js/main.js") ]]
[[ $(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' -H 'Origin: http://other.invalid' "http://$data/ws") == 403 ]]
if sudo grep -q 'synthetic-path-key' /var/log/overseas-cache/traffic.log; then exit 1; fi
for pair in 'overseas-cache-admin overseas-admin' 'ws-fanout ws-fanout' 'overseas-cache-config config-helper'; do
    read -r unit binary <<< "$pair"
    systemctl show "$unit" -p ExecStart --value | grep -F "/opt/overseas-cache-v2/bin/$binary" >/dev/null
done
sudo test ! -e /opt/ws-fanout/venv
sudo test ! -e /opt/nginx-overseas-cache-admin/server.py
sudo nginx -t -q
sudo /opt/overseas-cache-v2/bin/overseas-ops preflight --json > artifacts/install/fresh-preflight.json
sudo /opt/overseas-cache-v2/bin/overseas-ops doctor --json > artifacts/install/fresh-doctor.json
jq -e --arg version "$package_version" '.installedVersion == $version and (.checks | any(.id == "recovery-gate" and .state == "PASS"))' \
    artifacts/install/fresh-doctor.json >/dev/null
echo 'Fresh V2, Go services, no V1 venv, Recovery Gate, and Nginx TLS/cache passed'
install
check_services
login "$password"
sudo systemctl stop nginx
curl_local -b "$tmp/cookies" "http://$admin/api/v2/config" > "$tmp/config"
[[ $(systemctl show -p ActiveState --value nginx.service) == inactive ]]
nonce=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["csrfToken"])' < "$tmp/config")
curl --noproxy '*' --fail-with-body --silent --show-error --max-time 75 -b "$tmp/cookies" -H "Origin: http://$admin" -H "X-CSRF-Token: $nonce" -H 'Content-Type: application/json' \
    --data '{"originHost":"origin-v2.example","cdnHost":"cdn-v2.example","channelId":"fixture","accountId":"render","token":"synthetic-installed-token"}' \
    "http://$admin/api/v2/config" > "$tmp/saved" || {
        python3 -c 'import json,sys; print(json.load(sys.stdin).get("message",""))' < "$tmp/saved" || true
        diagnostics "$LINENO"
        # This fixture uses only synthetic Nginx data. Reproduce validation
        # under the installed helper's systemd restrictions for its stderr.
        sudo systemctl stop overseas-cache-config.service
        sudo mkdir -p /run/systemd/system/overseas-cache-config.service.d
        printf '[Service]\nType=oneshot\nExecStart=\nExecStart=/usr/sbin/nginx -t\n' | \
            sudo tee /run/systemd/system/overseas-cache-config.service.d/fixture-diagnostic.conf >/dev/null
        sudo systemctl daemon-reload
        sudo systemctl start overseas-cache-config.service || true
        sudo journalctl -u overseas-cache-config --no-pager -n 30 || true
        exit 1
    }
python3 -c 'import json,sys; r=json.load(sys.stdin); assert r["ok"] and r["backup"] and r["config"]["tokenPresent"]; assert "token" not in r["config"]' < "$tmp/saved"
systemctl is-active --quiet nginx
sudo journalctl -u overseas-cache-config.service --no-pager --grep 'event=nginx-start result=ok'
sudo systemctl restart overseas-cache-admin.service ws-fanout.service
check_services
login "$password"
install uninstall
[[ $(systemctl is-active overseas-cache-admin.service || true) != active ]]
[[ $(systemctl show -p ActiveState --value nginx.service) == inactive ]]
sudo systemctl start nginx
if sudo journalctl -u overseas-cache-config.service --no-pager --grep 'stop-sigterm.*timed out' -q; then
    echo 'The configuration helper did not shut down gracefully' >&2
    exit 1
fi
echo 'Repeat install, real config apply, restarts and uninstall passed'

sudo apt-get install -y python3-venv
v1_root=$tmp/historical-v1
mkdir "$v1_root"
bash tests/qualification/build-baselines.sh archive-v1 | tar -xf - -C "$v1_root"
initialize "$legacy_password"
sudo bash "$v1_root/scripts/install-admin.sh"
# Start with a V1 management VLAN that deliberately excludes localhost.
management_ip=192.0.2.27
legacy_admin=$management_ip:23000
sudo ip addr add "$management_ip/32" dev lo
printf '%s\n' 'OVERSEAS_ADMIN_ALLOWED_NETWORKS=192.0.2.0/24' | \
    sudo tee /etc/nginx/overseas-cache/admin.env >/dev/null
sudo systemctl restart overseas-cache-admin.service
curl_local --interface "$management_ip" --retry 8 --retry-connrefused --retry-delay 1 "http://$legacy_admin/login" >/dev/null
login "$legacy_password" "$legacy_admin"
# Preserve a non-default password, domain data, token and cache file across upgrade.
sudo sed -i -e 's/pgs26_p/legacy_channel/' -e 's/REPLACE_WITH_REAL_TOKEN/synthetic-legacy-token/' /etc/nginx/overseas-cache/settings.conf
sudo systemctl reload nginx
sudo cp /etc/nginx/overseas-cache/settings.conf "$tmp/old-settings"
sudo chmod 0644 "$tmp/old-settings"
sudo touch /var/cache/nginx/web_cache/fixture-sentinel
# Start a distinct upgrade history after the clean install scenario.
sudo mv /var/lib/overseas-cache-installer/original /var/lib/overseas-cache-installer/first-clean
install
check_services
login "$legacy_password"
sudo grep -Fxq 'OVERSEAS_ADMIN_ALLOWED_NETWORKS=192.0.2.0/24,127.0.0.1/32' /etc/nginx/overseas-cache/admin-v2.env
echo 'V1 management VLAN migration preserves local Admin login'
sudo cmp /etc/nginx/overseas-cache/settings.conf "$tmp/old-settings"
sudo test -f /var/cache/nginx/web_cache/fixture-sentinel
# Inject malformed Nginx site config into a throwaway copy of the archive.
cp -r "$package" "$tmp/invalid"
printf 'invalid_directive_v2_fixture;\n' >> "$tmp/invalid/nginx/sites-available/overseas-cache"
if sudo bash "$tmp/invalid/scripts/install-admin.sh"; then echo 'invalid install unexpectedly succeeded'; exit 1; fi
check_services
sudo nginx -t -q
login "$legacy_password"
install rollback
systemctl is-active --quiet overseas-cache-admin.service
curl_local --interface "$management_ip" --retry 8 --retry-connrefused --retry-delay 1 "http://$legacy_admin/login" >/dev/null
login "$legacy_password" "$legacy_admin"
sudo cmp /etc/nginx/overseas-cache/settings.conf "$tmp/old-settings"
sudo test -f /var/cache/nginx/web_cache/fixture-sentinel
echo 'V1 upgrade, injected install failure, and V2-to-V1 rollback passed'

sudo systemctl stop v2-fixture-origin.service
sudo /opt/ws-fanout/venv/bin/python "$root/tests/compare_fanout.py" \
    --v1 "$v1_root/ws-fanout/ws_fanout.py" --v2 "$package/bin/ws-fanout" \
    --cert "$tmp/cert.pem" --key "$tmp/key.pem" --output "$root/artifacts/install/fanout-v1-v2.json" --soak-seconds 300
