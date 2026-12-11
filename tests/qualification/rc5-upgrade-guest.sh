#!/usr/bin/env bash
# Runs only inside the disposable QEMU guest created by boot.sh.
set -Eeuo pipefail
[[ $EUID == 0 && $(hostname) == overseas-qualification && $(dpkg --print-architecture) == amd64 ]]
. /etc/os-release
[[ $ID == ubuntu && $VERSION_ID =~ ^(22|24|26)[.]04$ ]]
cd /home/qualification
tmp=$(mktemp -d)
chmod 0700 "$tmp"
cfg=/etc/nginx/overseas-cache
state=/var/lib/overseas-cache-installer
runtime=/opt/overseas-cache-v2
base=https://admin.qualification.invalid:23000
data=http://127.0.0.1:23333
token=lab-browser-rc5-upgrade-fixture
drop=/run/systemd/system/nginx.service.d/qualification-rc5-reload.conf
cleanup() {
    rm -f -- "$drop"
    systemctl daemon-reload || true
    rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'printf "Upgrade qualification failed near line %s\n" "$LINENO" >&2' ERR

admin() {
    curl --noproxy '*' --silent --show-error --max-time 45 \
        --cacert /etc/qual-boot/admin.crt \
        --resolve admin.qualification.invalid:23000:10.84.71.1 "$@"
}

session() {
    # systemd can report active before the Type=simple Admin opens its TLS listener.
    # Wait with a read-only request. Do not retry login or configuration writes.
    admin --interface 10.84.71.1 --retry 12 --retry-connrefused --retry-delay 1 --retry-max-time 18 \
        -f -o /dev/null "$base/login"
    printf '{"username":"admin","password":"%s"}' "$(cat lab-password)" |
        admin --interface 10.84.71.1 -f -c "$tmp/cookie" -H "Origin: $base" \
            -H 'Content-Type: application/json' --data @- "$base/api/v2/login" |
        jq -e '.ok' >/dev/null
}

stable_files() {
    sha256sum "$cfg/settings.conf" "$cfg/admin-v2.env" \
        /var/lib/overseas-cache-admin/admin-password.json \
        /etc/qual-boot/admin.crt /etc/qual-boot/admin.key
}

clear_transactions() {
    [[ ! -e $state/pending-install && ! -e $cfg/backups/pending && ! -e $cfg/backups/pending-start ]]
    flock -n "$state/install.lock" true
    flock -n "$cfg/.config.lock" true
}

check_preserved() {
    local label=$1 build=$2 payload code reads
    cmp "$build" "$runtime/build.json"
    stable_files | cmp "$tmp/confirmed.sha256" -
    for unit in nginx overseas-cache-admin ws-fanout overseas-cache-diagnostics overseas-cache-config.socket; do
        systemctl is-active --quiet "$unit"
    done
    [[ $(systemctl show nginx.service -p Restart --value) == on-failure ]]
    [[ $(systemctl show nginx.service -p RestartUSec --value) == 10s ]]
    [[ $(systemctl show nginx.service -p StartLimitIntervalUSec --value) == 0 ]]
    session
    code=$(admin --interface 10.84.72.1 -o /dev/null -w '%{http_code}' "$base/")
    [[ $code == 403 ]]
    payload=$(admin -f --interface 10.84.71.1 -b "$tmp/cookie" "$base/api/v2/config")
    [[ $payload != *"$token"* ]]
    jq -e '.ok and (.config | .originHost == "webcoder.atum.live" and .cdnHost == "webcodercdn.atum.live"
        and .channelId == "qualification-rc5-upgrade" and .accountId == "qualification" and .tokenPresent == true)' <<<"$payload" >/dev/null
    clear_transactions
    "$runtime/bin/overseas-ops" doctor --deep --json > "$tmp/doctor.json"
    jq -e 'any(.checks[]; .id == "original-snapshot" and .state == "PASS")
        and any(.checks[]; .id == "recovery-gate" and .state == "PASS")' "$tmp/doctor.json" >/dev/null
    jq -c '[.checks[] | {id, state}]' "$tmp/doctor.json"
    (
        reads=$(curl --noproxy '*' -fsS --max-time 5 "$data/render")
        [[ $reads == "qualified HTTPS sample "* ]]
        for _ in {1..8}; do
            if curl --noproxy '*' -fsS --max-time 5 -D - -o /dev/null "$data/templates/qualification.woff2" |
                tr -d '\r' | grep -Eiq '^X-Cache-Status: HIT$'; then exit 0; fi
            sleep 1
        done
        exit 1
    )
    timeout 30s "$tmp/python/bin/python" rc5-upgrade-client.py
    printf 'PASS %s: HTTPS, ACL, password, Renderer fields and protected Token, cache, WSS, transaction state and recovery policy\n' "$label"
}

mkdir -p "$cfg" "$tmp/rc4"
tar --strip-components=1 -xzf rc4.tar.gz -C "$tmp/rc4"
"$tmp/rc4/bin/overseas-admin" --init-password-file "$cfg/admin-password.json" < lab-password
bash "$tmp/rc4/scripts/install-admin.sh"
cmp "$tmp/rc4/build.json" "$runtime/build.json"
bash guest.sh stage-https
printf '%s\n' 'Verify rc.4 TLS and authentication before any upgrade attempt'
session
nonce=$(admin -f --interface 10.84.71.1 -b "$tmp/cookie" "$base/api/v2/config" | jq -er .csrfToken)
jq -nc --arg token "$token" '{originHost:"webcoder.atum.live",cdnHost:"webcodercdn.atum.live",
    channelId:"qualification-rc5-upgrade",accountId:"qualification",token:$token}' |
    admin -f --interface 10.84.71.1 -b "$tmp/cookie" -H "Origin: $base" \
        -H "X-CSRF-Token: $nonce" -H 'Content-Type: application/json' --data @- "$base/api/v2/config" |
    jq -e '.ok' >/dev/null
stable_files > "$tmp/confirmed.sha256"

python3 -m venv "$tmp/python"
"$tmp/python/bin/python" -m pip --disable-pip-version-check install -r v1/ws-fanout/requirements.txt
install -d /run/systemd/system/qual-boot-origin.service.d
printf '[Service]\nExecStart=\nExecStart=%s /home/qualification/rc5-upgrade-origin.py /etc/qual-boot/ca.crt /etc/qual-boot/key\n' \
    "$tmp/python/bin/python" > /run/systemd/system/qual-boot-origin.service.d/qualification-rc5.conf
systemctl daemon-reload
systemctl restart qual-boot-origin.service
check_preserved rc.4-baseline "$tmp/rc4/build.json"

# The first reload fails under an isolated systemd drop-in. Restoration can reload normally.
install -d "$(dirname "$drop")"
cat > "$tmp/reload-once" <<EOF
#!/bin/bash
if [[ ! -e $tmp/injected-reload ]]; then
    touch $tmp/injected-reload
    exit 1
fi
exec /usr/sbin/nginx -s reload
EOF
printf '[Service]\nExecReload=\nExecReload=/bin/bash %s\n' "$tmp/reload-once" > "$drop"
systemctl daemon-reload
code=0
bash package/scripts/install-admin.sh > "$tmp/failure.log" 2>&1 || code=$?
[[ $code != 0 && -f $tmp/injected-reload ]]
grep -F 'Previous installation restored' "$tmp/failure.log"
rm -f -- "$drop"
systemctl daemon-reload
check_preserved rc.4-restored-after-rc.5-failure "$tmp/rc4/build.json"

bash package/scripts/install-admin.sh
check_preserved rc.5-upgraded "$PWD/package/build.json"
admin -f --interface 10.84.71.1 -b "$tmp/cookie" "$base/" > "$tmp/console.html"
for anchor in overview configuration connections diagnostics; do
    grep -Fq "href=\"#$anchor\"" "$tmp/console.html"
done
echo 'PASS installed rc.5 served the authenticated four-route product shell'
