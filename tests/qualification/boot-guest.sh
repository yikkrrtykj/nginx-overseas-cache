#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID == 0 ]]
cd /home/qualification
action=$1
guest_error() {
    printf 'Guest %s failed near line %s\n' "$action" "$1"
    journalctl -k -b -n 12 --grep 'DENIED|integrity|IMA' --no-pager || true
    journalctl -n 35 -u nginx -u qual-boot-origin -u ws-fanout -u overseas-cache-admin -u overseas-cache-recovery --no-pager || true
}
trap 'guest_error "$LINENO"' ERR
config=/etc/nginx/overseas-cache
history=/var/lib/overseas-cache-installer
password_file=/home/qualification/lab-password
origin_ip=93.184.215.254
package=/home/qualification/package
product_install() { bash "$package/scripts/install-admin.sh" "$@"; }
local_curl() { curl --noproxy '*' --retry 10 --retry-connrefused --retry-delay 1 -sSf --max-time 4 "$@"; }
local_login() {
    local base=$1
    shift
    printf '{"username":"admin","password":"%s"}' "$(cat "$password_file")" |
        local_curl -H "Origin: $base" -H 'Content-Type: application/json' --data @- "$@" "$base/api/login" |
        python3 -c 'import json,sys; assert json.load(sys.stdin)["ok"]'
}
target_channel() {
    curl --noproxy '*' -fsS --max-time 5 -D - -o /dev/null http://127.0.0.1:23333/ |
        python3 -c 'from urllib.parse import parse_qs,urlsplit; import sys; values=[l.split(":",1)[1].strip() for l in sys.stdin if l.lower().startswith("location:")]; assert len(values)==1; print(parse_qs(urlsplit(values[0]).query)["channelId"][0])'
}
setup_v1() {
    mkdir -p "$config"
    echo 'OVERSEAS_ADMIN_ALLOWED_NETWORKS=127.0.0.1/32,10.84.71.0/24' > "$config/admin.env"
    cat "$password_file" | python3 v1/admin/server.py --init-password-file "$config/admin-password.json"
    bash v1/scripts/install-admin.sh
    sed -i 's/pgs26_p/qualification-boot/; s/REPLACE_WITH_REAL_TOKEN/fixture-boot-data-token/' "$config/settings.conf"
    systemctl reload nginx
    local_login http://127.0.0.1:23000
}

a05_check() {
    local scenario=$1 state=$2 runtime=/opt/overseas-cache-v2
    local before channel body service
    mkdir -p "$config"
    [[ ! -e $runtime/build.json && ! -e $config/settings.conf ]]
    "$package/bin/overseas-admin" --init-password-file "$config/admin-password.json" < "$password_file"
    if [[ $scenario == upgrade ]]; then
        mkdir -p historical-rc3
        tar --strip-components=1 -xzf rc3.tar.gz -C historical-rc3
        bash historical-rc3/scripts/install-admin.sh
        jq -e '.version == "v2.0.0-rc.3" and .commit == "e5c71103dbb794b441708ff48958b2758aeaa140" and .tree == "b664a7ffd20013e6360744038cd6ca1135963d96"' "$runtime/build.json"
        local_login http://127.0.0.1:23000
        sed -i 's/pgs26_p/qualification-a05/; s/REPLACE_WITH_REAL_TOKEN/fixture-a05-data-token/' "$config/settings.conf"
        systemctl reload nginx
        # systemctl reload returns before new workers finish replacing old ones.
        for _ in {1..10}; do
            if channel=$(target_channel) && [[ $channel == qualification-a05 ]]; then break; fi
            sleep 1
        done
        if [[ $channel != qualification-a05 ]]; then
            printf 'rc.3 did not serve the committed fixture channel (observed %s)\n' "$channel" >&2
            return 1
        fi
        before=$(sha256sum "$config/settings.conf" "$config/admin-v2.env" "$config/admin-password.json")
    fi
    systemctl stop nginx
    if [[ $state == failed ]]; then
        install -d /run/systemd/system/nginx.service.d
        local fault=/run/systemd/system/nginx.service.d/qualification-a05-failure.conf
        printf '[Service]\nExecStartPre=/bin/false\n' > "$fault"
        systemctl daemon-reload
        if systemctl start nginx; then
            echo 'Qualification fault did not fail Nginx' >&2
            return 1
        fi
        rm -- "$fault"
        systemctl daemon-reload
    fi
    [[ $(systemctl show -p ActiveState --value nginx.service) == "$state" ]]
    printf 'A05 before install: scenario=%s nginx=%s\n' "$scenario" "$state"
    product_install
    cmp "$package/build.json" "$runtime/build.json"
    for service in nginx ws-fanout overseas-cache-admin overseas-cache-config.socket; do
        systemctl is-active "$service"
    done
    local_login http://127.0.0.1:23000
    local_curl http://127.0.0.1:23334/healthz >/dev/null
    body=$(local_curl http://127.0.0.1:23333/render)
    [[ $body == fixture-response-* ]]
    [[ ! -e $history/pending-install && ! -e $config/backups/pending && ! -e $config/backups/pending-start ]]
    flock -n "$config/.config.lock" true
    if [[ $scenario == upgrade ]]; then
        channel=$(target_channel)
        [[ $channel == qualification-a05 ]]
        [[ $before == "$(sha256sum "$config/settings.conf" "$config/admin-v2.env" "$config/admin-password.json")" ]]
    fi
    printf 'PASS A05 %s from %s: active Nginx, authenticated management, live proxy and clear transaction state\n' "$scenario" "$state"
}

case "$1" in
rc5-from-rc4)
    bash ./rc5-upgrade-guest.sh
    ;;
a05-fresh-inactive|a05-fresh-failed|a05-upgrade-inactive|a05-upgrade-failed)
    scenario=${action#a05-}
    a05_check "${scenario%-*}" "${scenario##*-}"
    ;;
rc4-*)
    bash ./rc4-network.sh "$1"
    ;;
prepare)
    cat /etc/os-release
    uname -a
    install --version | head -n 1
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -q
    apt-get install -y nginx python3-venv curl gnupg jq
    mkdir -p v1 "$package"
    tar -xf v1.tar -C v1
    tar --strip-components=1 -xzf v2.tar.gz -C "$package"
    chmod 0755 v1/admin/server.py
    openssl rand -hex 25 | tr -d '\n' > "$password_file"
    chmod 0600 "$password_file"
    ;;
jammy-preparation)
    nginx -v 2>&1 | grep -F "nginx/1.18.0"
    code=0
    "$package/bin/overseas-ops" preflight --json > jammy-stock-preflight.json || code=$?
    [[ $code != 0 ]]
    jq -e 'any(.checks[]; (.id | startswith("nginx")) and .state == "FAIL")' jammy-stock-preflight.json
    printf "# Jammy non-product site sentinel\n" > /etc/nginx/sites-available/qualification-existing-site
    bash "$package/scripts/prepare-nginx.sh" --plan
    bash "$package/scripts/prepare-nginx.sh" --apply
    nginx -t -q
    grep -Fx "# Jammy non-product site sentinel" /etc/nginx/sites-available/qualification-existing-site
    "$package/bin/overseas-ops" preflight --json | jq -e '
        .os == "ubuntu 22.04" and any(.checks[]; .id == "os" and .state == "PASS")
        and any(.checks[]; .id == "nginx-version" and .state == "PASS")
        and any(.checks[]; .id == "nginx-modules" and .state == "PASS")
    '
    ;;
fresh-lan)
    install -d -m 0750 -o root -g www-data /var/cache/nginx
    mkdir -p "$config"
    "$package/bin/overseas-admin" --init-password-file "$config/admin-password.json" < "$password_file"
    systemctl stop nginx
    product_install
    systemctl is-active --quiet nginx
    grep -Fqx "OVERSEAS_ADMIN_ALLOW_HTTP=yes" "$config/admin-v2.env"
    ;&
fresh-lan-reboot)
    local_login http://127.0.0.1:23000
    nic=$(sed -n 's/^OVERSEAS_ADMIN_LAN_INTERFACE=//p' "$config/admin-v2.env")
    cidr=$(sed -n 's/^OVERSEAS_ADMIN_LAN_SUBNET=//p' "$config/admin-v2.env")
    [[ -n $nic && -n $cidr ]]
    lan=$(ip -j -4 addr show dev "$nic" | jq -r '.[0].addr_info[0].local')
    local_login "http://$lan:23000" --interface "$lan"
    systemctl stop overseas-cache-config.socket overseas-cache-config.service
    file=/run/overseas-cache-diagnostics/status.json
    before=$(jq -r .generatedAt "$file")
    for _ in {1..12}; do
        [[ $(jq -r .generatedAt "$file") == "$before" ]] || break
        sleep 1
    done
    jq -e --arg prior "$before" '.schemaVersion == 2 and .generatedAt != $prior' "$file"
    systemctl start overseas-cache-config.socket
    echo "PASS trusted DHCP LAN and loopback, independent diagnostics updates while Config Helper and socket are stopped"
    ;;
fresh-lan-uninstall)
    product_install uninstall
    [[ $(systemctl show -p ActiveState --value nginx.service) == inactive ]]
    systemctl start nginx
    mv "$history" /home/qualification/fresh-install-snapshot
    rm -f "$config/admin-password.json"
    ;;
origin)
    mkdir -p /etc/qual-boot
    printf '%s webcoder.atum.live webcodercdn.atum.live\n' "$origin_ip" >> /etc/hosts
    openssl req -nodes -x509 -newkey rsa:2048 -days 2 -subj '/CN=Qualification Boot Origin' \
        -addext 'subjectAltName=DNS:webcoder.atum.live,DNS:webcodercdn.atum.live' \
        -keyout /etc/qual-boot/key -out /etc/qual-boot/ca.crt >/dev/null 2>&1
    install /etc/qual-boot/ca.crt /usr/local/share/ca-certificates/qualification-boot.crt
    update-ca-certificates
    cat > /etc/systemd/system/qual-boot-origin.service <<EOF
[Unit]
Before=nginx.service network.target

[Service]
Type=simple
ExecStartPre=/bin/ip addr replace $origin_ip/32 dev lo
ExecStartPre=/bin/ip addr replace 10.84.71.1/32 dev lo
ExecStartPre=/bin/ip addr replace 10.84.72.1/32 dev lo
ExecStart=/usr/bin/python3 /home/qualification/origin.py /etc/qual-boot/ca.crt /etc/qual-boot/key

[Install]
WantedBy=multi-user.target
EOF
    systemctl enable --now qual-boot-origin nginx
    install -d -m 0750 -o root -g www-data /var/cache/nginx
    install -d -m 0750 -o www-data -g www-data /var/cache/nginx/web_cache
    ;;
provision)
    setup_v1
    [[ $(target_channel) == qualification-boot ]]
    mkdir -p install-observe
    cat > install-observe/systemctl <<'OBSERVE'
#!/usr/bin/env bash
if [[ $1 == enable && $2 == --now && $3 == ws-fanout.service ]]; then
    namei -l /opt/overseas-cache-v2/bin/ws-fanout >&2
    findmnt -T /opt/overseas-cache-v2/bin/ws-fanout -o TARGET,FSTYPE,OPTIONS >&2
    runuser -u overseas-fanout -- /opt/overseas-cache-v2/bin/ws-fanout --version || true
fi
exec /usr/bin/systemctl "$@"
OBSERVE
    chmod +x install-observe/systemctl
    PATH=/home/qualification/install-observe:$PATH product_install
    local_login http://127.0.0.1:23000
    printf 'PASS baseline V1 to candidate V2 on reboot VM\n'
    ;;
normal-reboot)
    local_login http://127.0.0.1:23000
    systemctl is-active nginx ws-fanout overseas-cache-config.socket overseas-cache-admin
    [[ $(target_channel) == qualification-boot ]]
    body=$(local_curl http://127.0.0.1:23333/render)
    [[ $body == fixture-response-* ]]
    grep '^OVERSEAS_ADMIN_ALLOWED_NETWORKS=' "$config/admin-v2.env"
    grep -Eq '^OVERSEAS_ADMIN_ALLOWED_NETWORKS=.*10[.]84[.]71[.]0/24' "$config/admin-v2.env"
    printf 'PASS guest reboot, original password/ACL and data plane\n'
    ;;
stage-https)
    cp "$config/admin-v2.env" /etc/qual-boot/default-admin.env
    openssl req -nodes -x509 -newkey rsa:2048 -days 2 -subj '/CN=admin.qualification.invalid' \
        -addext 'subjectAltName=DNS:admin.qualification.invalid' \
        -keyout /etc/qual-boot/admin.key -out /etc/qual-boot/admin.crt >/dev/null 2>&1
    chmod 0644 /etc/qual-boot/admin.crt
    chmod 0640 /etc/qual-boot/admin.key
    chgrp overseas-admin /etc/qual-boot/admin.key
    cat > "$config/admin-v2.env" <<'EOF'
OVERSEAS_ADMIN_HOST=10.84.71.1
OVERSEAS_ADMIN_ALLOWED_NETWORKS=10.84.71.0/24
OVERSEAS_ADMIN_ALLOWED_HOSTS=admin.qualification.invalid
OVERSEAS_ADMIN_TLS_CERT=/etc/qual-boot/admin.crt
OVERSEAS_ADMIN_TLS_KEY=/etc/qual-boot/admin.key
EOF
    systemctl reset-failed overseas-cache-admin
    systemctl restart overseas-cache-admin
    ;;
verify-https-reboot)
    base=https://admin.qualification.invalid:23000
    tls=(--cacert /etc/qual-boot/admin.crt --resolve admin.qualification.invalid:23000:10.84.71.1)
    local_login "$base" --interface 10.84.71.1 "${tls[@]}"
    code=$(curl --noproxy '*' -sS --max-time 3 --interface 10.84.72.1 "${tls[@]}" -o /dev/null -w '%{http_code}' "$base/")
    [[ $code == 403 ]]
    grep -qx 'OVERSEAS_ADMIN_ALLOWED_NETWORKS=10.84.71.0/24' "$config/admin-v2.env"
    [[ $(target_channel) == qualification-boot ]]
    echo 'PASS verified management HTTPS hostname, allowed and denied peers, and data plane after guest reboot'
    cp /etc/qual-boot/default-admin.env "$config/admin-v2.env"
    systemctl reset-failed overseas-cache-admin
    systemctl restart overseas-cache-admin
    ;;
pending-config|legacy-pending-config)
    # Seed the exact persistent state of a transaction after atomic replacement
    # of settings and before successful Nginx validation/reload.
    snap=admin-20261128T070000Z-$action
    if [[ $action == legacy-pending-config ]]; then
        systemctl stop overseas-cache-config.service
        install -m 0755 legacy-config-helper /opt/overseas-cache-v2/bin/config-helper
        rm /usr/local/lib/overseas-cache/config-helper
        [[ $(/opt/overseas-cache-v2/bin/config-helper --version 2>&1) == 8eaeb2aa8d8b ]]
    fi
    install -d -m 0700 "$config/backups/$snap"
    install -m 0600 "$config/settings.conf" "$config/backups/$snap/settings.conf"
    install -m 0600 /etc/nginx/conf.d/proxy-cache.conf "$config/backups/$snap/proxy-cache.conf"
    printf '%s' "$snap" > "$config/backups/pending"
    chmod 0600 "$config/backups/pending"
    sed -i 's/qualification-boot/qualification-uncommitted/' "$config/settings.conf"
    chmod 0600 "$config/settings.conf"
    [[ $(target_channel) == qualification-boot ]]
    sync
    printf 'Seeded on-disk pending config, active Nginx still confirmed baseline\n'
    if [[ $action == legacy-pending-config ]]; then
        mkdir legacy-upgrade-hook
        cat > legacy-upgrade-hook/systemctl <<'LEGACY'
#!/usr/bin/env bash
set -eu
/usr/bin/systemctl "$@"
if [[ $1 == daemon-reload ]]; then
    sync
    kill -KILL "$PPID"
    exit 137
fi
LEGACY
        chmod +x legacy-upgrade-hook/systemctl
        code=0
        PATH=/home/qualification/legacy-upgrade-hook:$PATH product_install || code=$?
        [[ $code == 137 && -s $config/backups/pending ]]
        [[ $(/opt/overseas-cache-v2/bin/config-helper --version 2>&1) == 8eaeb2aa8d8b ]]
        [[ $(/usr/local/lib/overseas-cache/config-helper --version 2>&1) == "$("$package/bin/config-helper" --version 2>&1)" ]]
        echo 'Interrupted upgrade immediately after loading the gate with the original runtime helper installed'
    fi
    ;;
check-legacy-pending-config)
    [[ $(target_channel) == qualification-boot && ! -e $config/backups/pending ]]
    [[ $(/opt/overseas-cache-v2/bin/config-helper --version 2>&1) == 8eaeb2aa8d8b ]]
    echo 'PASS boot recovered pending config with an original V2 runtime helper still installed'
    install -m 0755 "$package/bin/config-helper" /opt/overseas-cache-v2/bin/config-helper
    ;;
check-pending-config)
    channel=$(target_channel)
    if [[ $channel == qualification-boot && ! -e $config/backups/pending ]]; then
        echo 'PASS configuration recovered before any management request'
    elif [[ $channel == qualification-uncommitted && -f $config/backups/pending ]]; then
        echo 'FAIL boot activated uncommitted settings before the first Admin configuration request'
        touch /home/qualification/config-boot-failed
    else
        printf 'Unexpected post-boot state for staged config: %s\n' "$channel"
        exit 1
    fi
    if [[ -f $config/backups/pending ]]; then
        /opt/overseas-cache-v2/bin/config-helper --recover
        for _ in {1..12}; do
            if [[ $(target_channel) == qualification-boot ]]; then break; fi
            sleep 0.25
        done
        [[ $(target_channel) == qualification-boot ]]
        echo 'PASS explicit helper recovery restored the prior active config'
    fi
    ;;
interrupt-install)
    product_install rollback
    local_login http://127.0.0.1:23000
    # Stop precisely after replacements, at systemd's reload boundary.
    mkdir install-hook
    cat > install-hook/systemctl <<'EOF'
#!/usr/bin/env bash
if [[ $1 == daemon-reload && -s /var/lib/overseas-cache-installer/pending-install ]]; then
    printf 'installer process terminated at filesystem-to-systemd boundary\n'
    sync
    kill -KILL "$PPID"
    exit 137
fi
exec /usr/bin/systemctl "$@"
EOF
    chmod +x install-hook/systemctl
    code=0
    if PATH=/home/qualification/install-hook:$PATH product_install; then
        echo 'Interrupted install unexpectedly succeeded'
    else
        code=$?
    fi
    [[ $code == 137 ]]
    echo "interrupted installer status $code"
    [[ $(systemctl is-active overseas-cache-admin || true) == inactive ]]
    systemctl show -p ExecStart overseas-cache-admin | grep -q nginx-overseas-cache-admin/server.py
    grep -q /opt/overseas-cache-v2/bin/overseas-admin /etc/systemd/system/overseas-cache-admin.service
    ;;
pause-recovery)
    mkdir -p recovery-hook
    cat > recovery-hook/cp <<'RECOVER'
#!/usr/bin/env bash
set -eu
/usr/bin/cp "$@"
if [[ ${!#} == /etc/nginx/conf.d/proxy-cache.conf ]]; then
    sync
    touch /run/qual-recovery-paused
    exec sleep 600
fi
RECOVER
    chmod +x recovery-hook/cp
    systemd-run --unit=qual-paused-recovery --setenv="PATH=/home/qualification/recovery-hook:$PATH" \
        /bin/bash "$package/scripts/install-admin.sh" recover
    for _ in {1..100}; do
        [[ ! -e /run/qual-recovery-paused ]] || break
        sleep 0.1
    done
    [[ -e /run/qual-recovery-paused && -s $history/pending-install ]]
    systemctl is-active --quiet qual-paused-recovery
    if flock -n "$history/install.lock" true; then exit 1; fi
    echo 'Actual restoration paused after its first copy with journal and flock still held'
    ;;
committed-rollback)
    product_install
    product_install rollback
    ;;
rc2-upgrade)
    mkdir -p historical-rc2
    tar --strip-components=1 -xzf rc2.tar.gz -C historical-rc2
    bash historical-rc2/scripts/install-admin.sh
    [[ $(/opt/overseas-cache-v2/bin/overseas-ops --version) == v2.0.0-rc.2 ]]
    # Make the operator-owned V2 TLS material and ACL part of this upgrade test.
    stage_copy=/etc/qual-boot/rc2-admin.env
    cat > "$stage_copy" <<'ENV'
OVERSEAS_ADMIN_HOST=10.84.71.1
OVERSEAS_ADMIN_ALLOWED_NETWORKS=10.84.71.0/24
OVERSEAS_ADMIN_ALLOWED_HOSTS=admin.qualification.invalid
OVERSEAS_ADMIN_TLS_CERT=/etc/qual-boot/admin.crt
OVERSEAS_ADMIN_TLS_KEY=/etc/qual-boot/admin.key
ENV
    install -m 0600 "$stage_copy" "$config/admin-v2.env"
    systemctl restart overseas-cache-admin
    tls=(--cacert /etc/qual-boot/admin.crt --resolve admin.qualification.invalid:23000:10.84.71.1 --interface 10.84.71.1)
    local_login https://admin.qualification.invalid:23000 "${tls[@]}"
    first=$(local_curl -D - -o /dev/null http://127.0.0.1:23333/templates/sample.woff2)
    grep -Eqi '^x-cache-status: (MISS|HIT)' <<< "$first"
    before=$(sha256sum "$config/admin-v2.env" "$config/settings.conf" /etc/qual-boot/admin.crt /etc/qual-boot/admin.key)
    product_install
    [[ $before == "$(sha256sum "$config/admin-v2.env" "$config/settings.conf" /etc/qual-boot/admin.crt /etc/qual-boot/admin.key)" ]]
    local_login https://admin.qualification.invalid:23000 "${tls[@]}"
    second=$(local_curl -D - -o /dev/null http://127.0.0.1:23333/templates/sample.woff2)
    grep -qi '^x-cache-status: HIT' <<< "$second"
    [[ $(target_channel) == qualification-boot ]]
    echo 'PASS exact rc.2 upgrade retains password, configuration, TLS identities, ACL, and cache'
    ;;
committed-uninstall)
    product_install
    product_install uninstall
    ;;
check-interrupt)
    local_login http://127.0.0.1:23000
    if systemctl show -p ExecStart overseas-cache-admin | grep -q nginx-overseas-cache-admin/server.py; then
        echo 'PASS interrupted installation boot restored the V1 service definition'
    else
        echo 'FAIL boot started the V2 service from the interrupted, uncommitted upgrade'
        touch /home/qualification/install-boot-failed
    fi
    [[ $(target_channel) == qualification-boot ]]
    journalctl -b -u overseas-cache-recovery.service --no-pager
    [[ ! -e "$history/pending-install" ]]
    for component in /usr/local/lib/overseas-cache/install-admin.sh /etc/systemd/system/overseas-cache-recovery.service \
        /etc/systemd/system/{nginx,ws-fanout,overseas-cache-admin}.service.d/overseas-cache-recovery.conf; do
        [[ -f $component ]]
    done
    [[ ! -e /home/qualification/install-boot-failed && ! -e /home/qualification/config-boot-failed ]]
    ;;
*) exit 2 ;;
esac
