#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID == 0 && $(hostname) == overseas-qualification ]]
cd /home/qualification
config=/etc/nginx/overseas-cache
history=/var/lib/overseas-cache-installer
fixture=/etc/qual-boot
ops=/opt/overseas-cache-v2/bin/overseas-ops
admin=overseas-cache-admin.service
package=/home/qualification/package
origin_ip=93.184.215.254
old=192.168.47.123
same=192.168.41.70
cross=192.168.48.70

wait_until() {
    local attempts=$1
    shift
    while (( attempts-- > 0 )); do
        if "$@"; then return; fi
        sleep 1
    done
    return 1
}
absent() {
    if "$@"; then
        printf 'Unexpected success: %s\n' "$1" >&2
        return 1
    fi
}
measure() {
    printf 'sample=%s boot_id=%s uptime=%s pending_install=%s pending_config=%s pending_start=%s\n' \
        "$1" "$(cat /proc/sys/kernel/random/boot_id)" "$(cut -d' ' -f1 /proc/uptime)" \
        "$(test ! -e "$history/pending-install" && echo no || echo yes)" \
        "$(test ! -e "$config/backups/pending" && echo no || echo yes)" \
        "$(test ! -e "$config/backups/pending-start" && echo no || echo yes)"
    systemctl show nginx.service "$admin" overseas-cache-diagnostics.service \
        -p Id -p ActiveState -p SubState -p Result -p NRestarts -p CPUUsageNSec -p MemoryCurrent
}
login_at() {
    local url=https://admin.qualification.invalid:23000
    printf '{"username":"admin","password":"%s"}' "$(cat lab-password)" |
        curl --noproxy '*' -fsS --max-time 4 --cacert "$fixture/admin.crt" \
            --resolve "admin.qualification.invalid:23000:$1" \
            -H "Origin: $url" -H 'Content-Type: application/json' --data @- "$url/api/login" |
        jq -e '.ok == true' >/dev/null
}
readiness_uptime() { cut -d' ' -f1 /proc/uptime; }
await_readiness() {
    local deadline=$((SECONDS + 12))
    until "$@"; do
        (( SECONDS < deadline )) || return 1
        sleep 0.1
    done
}
rollback_https() {
    curl --noproxy '*' -fsS --max-time 1 --cacert "$fixture/admin.crt" \
        --resolve admin.qualification.invalid:23000:127.0.0.1 "$admin_url/login" -o /dev/null
}
rollback_api() {
    local connect=(--noproxy '*' -fsS --max-time 1 --cacert "$fixture/admin.crt"
        --resolve admin.qualification.invalid:23000:127.0.0.1)
    printf '{"username":"admin","password":"%s"}' "$(cat lab-password)" |
        curl "${connect[@]}" -c "$cookie" -H "Origin: $admin_url" \
            -H 'Content-Type: application/json' --data @- "$admin_url/api/v2/login" |
        jq -e '.ok == true' >/dev/null || return 1
    curl "${connect[@]}" -b "$cookie" "$admin_url/api/v2/diagnostics" |
        jq -e '.ok == true and .diagnostics.schemaVersion == 2' >/dev/null
}
admin_url=https://admin.qualification.invalid:23000
admin_curl() {
    local address=$1
    shift
    curl --noproxy '*' --silent --show-error --max-time 65 --cacert "$fixture/admin.crt" \
        --resolve "admin.qualification.invalid:23000:$address" "$@"
}
lan_curl() {
    ip netns exec rc4-dhcp curl --noproxy '*' --silent --show-error --max-time 12 \
        --cacert "$fixture/admin.crt" --resolve "admin.qualification.invalid:23000:$same" "$@"
}
local_session() {
    umask 077
    printf '{"username":"admin","password":"%s"}' "$(cat lab-password)" |
        admin_curl 127.0.0.1 -f -c "$fixture/rc4-cookie" -H "Origin: $admin_url" \
            -H 'Content-Type: application/json' --data @- "$admin_url/api/login" |
        jq -e '.ok' >/dev/null
}
local_config() {
    admin_curl 127.0.0.1 -f -b "$fixture/rc4-cookie" "$admin_url/api/config"
}
submit_config() {
    local channel=$1 nonce
    nonce=$(local_config | jq -er .csrfToken)
    jq -nc --arg channel "$channel" '{
        originHost:"webcoder.atum.live",cdnHost:"webcodercdn.atum.live",
        channelId:$channel,accountId:"qualification"
    }' |
        admin_curl 127.0.0.1 -b "$fixture/rc4-cookie" -H "Origin: $admin_url" \
            -H "X-CSRF-Token: $nonce" -H 'Content-Type: application/json' \
            --data @- "$admin_url/api/config"
}
stable_files() {
    sha256sum /opt/overseas-cache-v2/build.json /etc/nginx/sites-available/overseas-cache \
        /etc/nginx/conf.d/proxy-cache.conf "$config/admin-v2.env" "$config/settings.conf" \
        /var/lib/overseas-cache-admin/admin-password.json "$fixture/admin.crt" "$fixture/admin.key"
}
assert_clear() {
    [[ ! -e $history/pending-install && ! -e $config/backups/pending && ! -e $config/backups/pending-start ]]
    flock -n "$history/install.lock" true
    flock -n "$config/.config.lock" true
}
validation_hook() {
    install -d /etc/systemd/system/overseas-cache-nginx-check.service.d
    cat > /etc/systemd/system/overseas-cache-nginx-check.service.d/qualification.conf <<'EOF'
[Service]
ExecStart=
ExecStart=/bin/bash /etc/qual-boot/rc4-validate
EOF
    cat > "$fixture/rc4-validate" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
/usr/sbin/nginx -t -q
if grep -qF 'rc4-qualification-invalid' /etc/nginx/overseas-cache/settings.conf; then
    echo 'Qualification: failing candidate validation after real nginx -t'
    exit 1
fi
if grep -qF 'rc4-qualification-interrupted' /etc/nginx/overseas-cache/settings.conf; then
    touch /run/qual-rc4-validation-hit
    sleep 30
fi
EOF
    systemctl daemon-reload
}
gate_waits() {
    local minimum=$1 attempts
    attempts=$(journalctl -b -u overseas-cache-recovery --no-pager \
        --grep 'event=recovery-gate result=waiting-for-upstream-dns' | grep -cF 'result=waiting-for-upstream-dns' || true)
    (( attempts >= minimum )) && [[ $(systemctl show --value -p ActiveState overseas-cache-recovery) == activating ]]
}
verify_combination() {
    local transaction=$1 minimum=$2 started
    absent resolved webcoder.atum.live
    absent resolved webcodercdn.atum.live
    wait_until 46 gate_waits 2
    measure "$transaction-dns-blocked"
    systemctl show overseas-cache-recovery -p ActiveState -p CPUUsageNSec -p MemoryCurrent -p NRestarts
    [[ $(systemctl show --value -p MainPID nginx) == 0 ]]
    [[ $(systemctl show --value -p MainPID "$admin") == 0 ]]
    [[ $(systemctl show --value -p MainPID ws-fanout) == 0 ]]
    absent health
    absent flock -n "$history/install.lock" true
    if [[ $transaction == install ]]; then
        [[ -s $history/pending-install ]]
    else
        [[ -s $config/backups/pending ]]
    fi
    wait_until 185 gate_waits "$minimum"
    measure "$transaction-dns-still-blocked"
    systemctl show overseas-cache-recovery -p ActiveState -p CPUUsageNSec -p MemoryCurrent -p NRestarts
    started=$SECONDS
    dns_hosts both
    wait_until 45 health
    wait_until 15 login_at 127.0.0.1
    printf 'scenario=%s gate_dns_waits_at_least=%s recovered_in_seconds=%s\n' "$transaction" "$minimum" "$((SECONDS-started))"
    assert_clear
    stable_files | cmp "$fixture/rc4-before.sha256" -
    "$ops" doctor --deep --json | jq -e 'any(.checks[]; .id == "original-snapshot" and .state == "PASS")'
    journalctl -b -u overseas-cache-recovery -u nginx --no-pager
    measure "$transaction-dns-recovered"
    echo "PASS $transaction interruption, hard power cut, extended DNS outage and autonomous recovery"
}
health() { curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:23334/healthz >/dev/null; }
listener() { ss -H -4 -ltn 'sport = :23000' | awk -v target="$1:23000" '$4 == target { found=1 } END { exit !found }'; }
dns_hosts() {
    local mode=$1
    local records=/etc/dnsmasq.d/qualification.hosts
    : > "$records"
    if [[ $mode == origin || $mode == both ]]; then printf '%s webcoder.atum.live\n' "$origin_ip" >> "$records"; fi
    if [[ $mode == cdn || $mode == both ]]; then printf '%s webcodercdn.atum.live\n' "$origin_ip" >> "$records"; fi
    if systemctl is-active --quiet qual-rc4-dns.service; then
        systemctl kill --signal=HUP --kill-who=main qual-rc4-dns.service
    else
        systemctl start qual-rc4-dns.service
    fi
}
resolved() { getent ahostsv4 "$1" | grep -q "^$origin_ip "; }
failed_nginx() { journalctl -b -u nginx.service --no-pager --grep 'host not found in upstream' | grep -Fq 'host not found in upstream'; }
nginx_retried() { [[ $(systemctl show -p NRestarts --value nginx.service) -ge 2 ]]; }
lease() {
    local address=$1 prefix=$2 server_address=$3
    systemctl is-active --quiet systemd-networkd.service
    install -d /run/systemd/network
    cat > /run/systemd/network/05-rc4-test-lan.network <<'EOF'
[Match]
Name=rc4lan

[Network]
DHCP=ipv4
LinkLocalAddressing=no
IPv6AcceptRA=no

[DHCPv4]
UseDNS=no
UseRoutes=no
UseNTP=no
EOF
    if ! ip link show rc4lan >/dev/null 2>&1; then
        ip netns add rc4-dhcp
        ip link add rc4lan type veth peer name rc4peer
        ip link set rc4peer netns rc4-dhcp
        ip -n rc4-dhcp link set rc4peer up
    fi
    ip link set rc4lan down
    ip -n rc4-dhcp -4 addr flush dev rc4peer
    ip -4 addr flush dev rc4lan scope global
    ip -n rc4-dhcp addr add "$server_address/$prefix" dev rc4peer
    local unit=qual-rc4-dhcp@$address.service
    systemctl start "$unit"
    networkctl reload
    ip link set rc4lan up
    networkctl reconfigure rc4lan
    if ! wait_until 24 bash -c 'ip -j -4 addr show dev rc4lan | jq -e --arg ip "$1" '\''.[] | .addr_info[] | .local == $ip'\'' >/dev/null' _ "$address"; then
        journalctl -b -u "$unit" -u systemd-networkd.service --no-pager -n 40
        return 1
    fi
    journalctl -b -u "$unit" --no-pager --grep 'DHCPACK' | grep -F "DHCPACK(rc4peer) $address"
    ip -j -4 addr show dev rc4lan | jq -e --arg ip "$address" --argjson prefix "$prefix" \
        'any(.[0].addr_info[]; .local == $ip and .prefixlen == $prefix)'
    systemctl stop "$unit"
}

lan_status() {
    local address=$1 peer=$2
    ip netns exec rc4-dhcp curl --noproxy '*' --silent --show-error --max-time 5 \
        --cacert "$fixture/admin.crt" --resolve "admin.qualification.invalid:23000:$address" \
        --interface "$peer" -o /dev/null -w '%{http_code}' "$admin_url/api/session"
}

add_unapproved_peer() {
    ip -n rc4-dhcp addr add 192.168.49.10/32 dev rc4peer
    ip route replace 192.168.49.10/32 dev rc4lan
}

remove_lan_fixture() {
    local links namespaces
    links=$(ip -j link show)
    if jq -e 'any(.[]; .ifname == "rc4lan")' <<< "$links" >/dev/null; then
        ip link del rc4lan
    fi
    namespaces=$(ip netns list)
    if awk '$1=="rc4-dhcp" {found=1} END {exit !found}' <<< "$namespaces"; then
        ip netns del rc4-dhcp
    fi
    rm -f /run/systemd/network/05-rc4-test-lan.network
    networkctl reload
    ip -j link show | jq -e 'all(.[]; .ifname != "rc4lan")' >/dev/null
    ip netns list | awk '$1=="rc4-dhcp" {found=1} END {exit found+0}'
    [[ ! -e /run/systemd/network/05-rc4-test-lan.network ]]
}

nginx_stopped() {
    local state jobs
    state=$(systemctl show --value -p ActiveState nginx.service) || return 1
    [[ $state == inactive || $state == failed ]] || return 1
    [[ $(systemctl show --value -p MainPID nginx.service) == 0 ]] || return 1
    jobs=$(systemctl list-jobs --no-legend --no-pager) || return 1
    awk '$2=="nginx.service" {found=1} END {exit found+0}' <<< "$jobs"
}

case "$1" in
rc4-prepare-rc3)
    [[ $(. /etc/os-release; printf '%s' "$VERSION_ID") == 22.04 ]]
    apt-get install -y --no-install-recommends dnsmasq-base iptables
    mkdir -p historical-rc3
    tar --strip-components=1 -xzf rc3.tar.gz -C historical-rc3
    bash historical-rc3/scripts/install-admin.sh
    jq -e '.version == "v2.0.0-rc.3" and .commit == "e5c71103dbb794b441708ff48958b2758aeaa140"' /opt/overseas-cache-v2/build.json
    rm -f /etc/systemd/system/nginx.service.d/overseas-cache-startup.conf
    systemctl daemon-reload
    install -m 0600 "$config/admin-v2.env" "$fixture/rc4-admin-original"
    sed -E "s/^OVERSEAS_ADMIN_HOST=.*/OVERSEAS_ADMIN_HOST=$old/;s@^OVERSEAS_ADMIN_ALLOWED_NETWORKS=.*@OVERSEAS_ADMIN_ALLOWED_NETWORKS=192.168.40.0/21@" \
        "$fixture/rc4-admin-original" > "$fixture/rc4-admin-fixed"
    install -m 0600 "$fixture/rc4-admin-fixed" "$config/admin-v2.env"
    ip addr add "$old/21" dev lo
    systemctl restart "$admin"
    wait_until 8 login_at "$old"
    ip addr del "$old/21" dev lo
    cp /etc/nsswitch.conf "$fixture/rc4-nsswitch-original"
    cp /etc/hosts "$fixture/rc4-hosts-original"
    cp -a /etc/resolv.conf "$fixture/rc4-resolv-original"
    sed -i -E 's/^hosts:.*/hosts: files dns/' /etc/nsswitch.conf
    sed -i '/webcoder\.atum\.live/d' /etc/hosts
    printf '127.0.1.1 overseas-qualification\n' >> /etc/hosts
    rm /etc/resolv.conf
    printf 'nameserver 127.0.0.153\noptions timeout:1 attempts:1\n' > /etc/resolv.conf
    cat > /etc/systemd/system/qual-rc4-dns.service <<'EOF'
[Service]
ExecStartPre=/usr/sbin/ip addr replace 127.0.0.153/32 dev lo
ExecStart=/usr/sbin/dnsmasq --keep-in-foreground --conf-file=/dev/null --no-resolv --no-hosts --bind-interfaces --listen-address=127.0.0.153 --addn-hosts=/etc/dnsmasq.d/qualification.hosts
EOF
    mkdir -p /etc/dnsmasq.d
    cat > /etc/systemd/system/qual-rc4-dhcp@.service <<'EOF'
[Service]
ExecStart=/usr/sbin/ip netns exec rc4-dhcp /usr/sbin/dnsmasq --keep-in-foreground --conf-file=/dev/null --port=0 --interface=rc4peer --bind-interfaces --dhcp-authoritative --leasefile-ro --dhcp-range=%i,%i,2m
EOF
    systemctl daemon-reload
    ;;
rc4-reproduce-rc3-and-upgrade)
    wait_until 20 failed_nginx
    wait_until 20 bash -c '[[ $(systemctl show -p NRestarts --value overseas-cache-admin.service) -ge 2 ]]'
    journalctl -b -u "$admin" --no-pager --grep 'cannot assign requested address' | grep -F 'cannot assign requested address'
    dns_hosts both
    wait_until 6 resolved webcoder.atum.live
    wait_until 6 resolved webcodercdn.atum.live
    absent systemctl is-active --quiet nginx
    measure rc3-failure
    lease "$same" 21 192.168.40.1
    before=$(sha256sum "$config/admin-v2.env" "$config/settings.conf" "$fixture/admin.crt" "$fixture/admin.key")
    bash "$package/scripts/install-admin.sh"
    [[ $before == "$(sha256sum "$config/admin-v2.env" "$config/settings.conf" "$fixture/admin.crt" "$fixture/admin.key")" ]]
    wait_until 8 login_at "$same"
    login_at 127.0.0.1
    health
    measure rc4-upgraded-from-failed
    echo 'PASS exact rc.3 cold-start and stale fixed-IP reproduction; RC4-A starts failed Nginx and retains HTTPS, ACL and credentials'
    ;;
rc4-stage-cold-start)
    systemctl stop qual-rc4-dns.service
    absent resolved webcoder.atum.live
    # Block new external IPv4 sessions before the product units start.
    # Leave the loopback fixtures, DHCP broadcast and QEMU host SSH path open.
    cat > /etc/systemd/system/qual-rc4-offline.service <<'EOF'
[Unit]
Description=Isolate the disposable qualification guest from external IPv4
Before=nginx.service overseas-cache-admin.service overseas-cache-diagnostics.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/iptables -I OUTPUT ! -o lo ! -d 10.0.2.0/24 -m addrtype --dst-type UNICAST -m conntrack --ctstate NEW -j REJECT
ExecStart=/usr/sbin/ip6tables -I OUTPUT ! -o lo -m addrtype --dst-type UNICAST -m conntrack --ctstate NEW -j REJECT
ExecStop=/usr/sbin/iptables -D OUTPUT ! -o lo ! -d 10.0.2.0/24 -m addrtype --dst-type UNICAST -m conntrack --ctstate NEW -j REJECT
ExecStop=/usr/sbin/ip6tables -D OUTPUT ! -o lo -m addrtype --dst-type UNICAST -m conntrack --ctstate NEW -j REJECT

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable qual-rc4-offline.service
    ;;
rc4-verify-cold-start)
    wait_until 40 failed_nginx
    wait_until 40 nginx_retried
    systemctl is-active --quiet qual-rc4-offline.service
    iptables -C OUTPUT ! -o lo ! -d 10.0.2.0/24 -m addrtype --dst-type UNICAST -m conntrack --ctstate NEW -j REJECT
    ip6tables -C OUTPUT ! -o lo -m addrtype --dst-type UNICAST -m conntrack --ctstate NEW -j REJECT
    dns_hosts none
    login_at 127.0.0.1
    absent health
    before=$(jq -r .generatedAt /run/overseas-cache-diagnostics/status.json)
    wait_until 20 bash -c 'jq -e --arg before "$1" '\''.generatedAt != $before'\'' /run/overseas-cache-diagnostics/status.json >/dev/null' _ "$before"
    measure rc4-offline-cold-start
    for mode in origin cdn; do
        since=$(date -u '+%F %T UTC')
        dns_hosts "$mode"
        if [[ $mode == origin ]]; then waiting=webcodercdn.atum.live; present=webcoder.atum.live; else waiting=webcoder.atum.live; present=webcodercdn.atum.live; fi
        wait_until 6 resolved "$present"
        absent resolved "$waiting"
        wait_until 20 bash -c 'journalctl -b -u nginx --since "$2" --no-pager --grep "host not found in upstream" | grep -Fq "$1:443"' _ "$waiting" "$since"
        absent health
        measure "rc4-$mode-only"
    done
    start=$SECONDS
    dns_hosts both
    wait_until 32 health
    printf 'elapsed_recovery_seconds=%s\n' "$((SECONDS-start))"
    curl --noproxy '*' -fsS --max-time 4 http://127.0.0.1:23333/render | grep -E '^fixture-response-' >/dev/null
    measure rc4-dns-recovered
    systemctl disable --now qual-rc4-offline.service
    systemctl stop nginx
    sleep 12
    [[ $(systemctl show -p ActiveState --value nginx.service) == inactive ]]
    absent health
    measure rc4-manual-stop
    staged=$(mktemp -d)
    cp -a "$package/." "$staged/"
    printf 'invalid_rc4_fixture;\n' >> "$staged/nginx/sites-available/overseas-cache"
    before=$(sha256sum "$config/admin-v2.env" "$config/settings.conf" "$fixture/admin.crt" "$fixture/admin.key")
    cookie=$(mktemp)
    for sample in {1..10}; do
        started=$(readiness_uptime)
        log=$(mktemp)
        absent bash "$staged/scripts/install-admin.sh" > "$log" 2>&1
        restored=$(readiness_uptime)
        grep -F 'installation-rollback result=complete' "$log"
        rm -f -- "$log"
        [[ $before == "$(sha256sum "$config/admin-v2.env" "$config/settings.conf" "$fixture/admin.crt" "$fixture/admin.key")" ]]
        [[ $(systemctl show -p ActiveState --value nginx.service) == inactive && ! -e $history/pending-install ]]
        launched=$(systemctl show --value -p ExecMainStartTimestampMonotonic "$admin")
        [[ $launched =~ ^[1-9][0-9]*$ ]]
        await_readiness listener 127.0.0.1
        listening=$(readiness_uptime)
        await_readiness rollback_https
        tls=$(readiness_uptime)
        await_readiness rollback_api
        authenticated=$(readiness_uptime)
        printf 'B12 sample=%s attempt_started_uptime_s=%s restore_observed_uptime_s=%s process_started_monotonic_us=%s listener_observed_uptime_s=%s tls_observed_uptime_s=%s authenticated_api_observed_uptime_s=%s manual_intervention=no\n' \
            "$sample" "$started" "$restored" "$launched" "$listening" "$tls" "$authenticated"
    done
    rm -f -- "$cookie"
    rm -rf -- "$staged"
    measure rc4-rejected-upgrade-restored-inactive
    bash "$package/scripts/install-admin.sh"
    health
    measure rc4-upgraded-from-inactive
    echo 'PASS offline Admin and diagnostics, separate Origin/CDN failures, DNS recovery, manual-stop semantics, and inactive installation'
    ;;
rc4-management)
    lease "$old" 21 192.168.40.1
    wait_until 8 login_at "$old"
    measure rc4-fixed-lan
    # A broad old ACL cannot authorize migration at cold boot, but a
    # running Admin can observe the real fixed address and exact interface.
    sed -E 's@^OVERSEAS_ADMIN_ALLOWED_NETWORKS=.*@OVERSEAS_ADMIN_ALLOWED_NETWORKS=192.168.0.0/16@' \
        "$fixture/rc4-admin-fixed" > "$config/admin-v2.env"
    systemctl restart "$admin"
    wait_until 8 login_at "$old"
    lease "$same" 21 192.168.40.1
    wait_until 8 login_at "$same"
    "$ops" management-summary | grep -Fx "Management URL: https://$same:23000/"
    "$ops" doctor --json | jq -e 'any(.checks[]; .id == "management-listener" and .state == "PASS")'
    absent listener "$old"
    measure rc4-same-subnet
    lease "$cross" 21 192.168.48.1
    wait_until 8 absent listener "$same"
    absent listener "$cross"
    absent login_at "$cross"
    login_at 127.0.0.1
    measure rc4-cross-subnet-fallback
    install -m 0600 "$fixture/rc4-admin-fixed" "$config/admin-v2.env"
    lease "$same" 21 192.168.40.1
    ip link add rc4other type dummy
    ip addr add 192.168.43.85/21 dev rc4other
    ip link set rc4other up
    systemctl restart "$admin"
    wait_until 8 login_at 127.0.0.1
    absent listener "$same"
    absent listener 192.168.43.85
    measure rc4-ambiguous-fallback
    ip link del rc4other
    wait_until 8 login_at "$same"
    cmp "$config/admin-v2.env" "$fixture/rc4-admin-fixed"
    journalctl -b -u "$admin" --no-pager --grep 'event=management-binding'
    "$ops" doctor --json | jq -e 'any(.checks[]; .id == "management-loopback" and .state == "PASS")'
    measure rc4-dhcp-migration-and-fallback
    echo 'PASS real DHCP same-subnet and cross-subnet leases, ambiguous interface fallback, and unchanged TLS/ACL settings'
    ;;
rc4-offline-lan)
    before=$(sha256sum "$config/admin-v2.env" "$fixture/admin.crt" "$fixture/admin.key")
    systemctl start qual-rc4-offline.service
    systemctl stop qual-rc4-dns.service
    absent resolved webcoder.atum.live
    absent resolved webcodercdn.atum.live
    umask 077
    jar=$fixture/rc4-lan-cookie
    printf '{"username":"admin","password":"%s"}' "$(cat lab-password)" |
        lan_curl -f -c "$jar" -H "Origin: $admin_url" -H 'Content-Type: application/json' \
            --data @- "$admin_url/api/login" | jq -e '.ok' >/dev/null
    nonce=$(lan_curl -f -b "$jar" "$admin_url/api/config" | jq -er 'select(.ok).csrfToken')
    stable_files > "$fixture/rc4-before.sha256"
    generated=$(lan_curl -f -b "$jar" "$admin_url/api/diagnostics" | jq -er 'select(.ok).diagnostics.generatedAt')
    advanced=false
    for _ in {1..18}; do
        current=$(lan_curl -f -b "$jar" "$admin_url/api/diagnostics" | jq -er 'select(.ok).diagnostics.generatedAt')
        if [[ $current != "$generated" ]]; then advanced=true; break; fi
        sleep 1
    done
    [[ $advanced == true ]]
    ip -n rc4-dhcp addr add 192.168.49.10/32 dev rc4peer
    # Preserve a route for return packets so Admin's peer ACL decides.
    ip route add 192.168.49.10/32 dev rc4lan
    status=$(lan_curl --interface 192.168.49.10 -o /dev/null -w '%{http_code}' "$admin_url/api/session")
    [[ $status == 403 ]]
    jq -nc '{originHost:"webcoder.atum.live",cdnHost:"webcodercdn.atum.live",channelId:"offline-fixture",accountId:"qualification"}' |
        lan_curl -b "$jar" -H "Origin: $admin_url" -H "X-CSRF-Token: $nonce" \
            -H 'Content-Type: application/json' --data @- "$admin_url/api/config" |
        jq -e '.ok == false' >/dev/null
    assert_clear
    stable_files | cmp "$fixture/rc4-before.sha256" -
    [[ $before == "$(sha256sum "$config/admin-v2.env" "$fixture/admin.crt" "$fixture/admin.key")" ]]
    ip route del 192.168.49.10/32 dev rc4lan
    ip -n rc4-dhcp addr del 192.168.49.10/32 dev rc4peer
    dns_hosts both
    systemctl stop qual-rc4-offline.service
    rm -f "$jar"
    measure rc4-offline-lan
    echo 'PASS real DHCP LAN TLS login, live diagnostics, configuration read, denied peer and failed offline mutation'
    ;;
rc4-management-boundaries)
    # Keep a verified peer and a denied peer connected to the old listener.
    lease "$old" 21 192.168.40.1
    wait_until 8 listener "$old"
    add_unapproved_peer
    signals=$(mktemp -d)
    ip netns exec rc4-dhcp python3 ./rc4-lan-peer.py "$old" "$fixture/admin.crt" "$signals" &
    peer_process=$!
    wait_until 10 test -e "$signals/ready"
    lease "$same" 21 192.168.40.1
    add_unapproved_peer
    wait_until 10 listener "$same"
    absent listener "$old"
    touch "$signals/migrated"
    wait "$peer_process"
    [[ $(lan_status "$same" 192.168.40.1) == 200 ]]
    [[ $(lan_status "$same" 192.168.49.10) == 403 ]]
    absent lan_status "$old" 192.168.40.1
    cmp "$config/admin-v2.env" "$fixture/rc4-admin-fixed"
    ip route del 192.168.49.10/32 dev rc4lan
    rm -- "$signals/ready" "$signals/migrated"
    rmdir -- "$signals"
    echo 'PASS established TLS connections keep their ACL outcome or disconnect, and fresh connections use only the authorized migrated listener'

    # An explicit /32 for the new local address can permit a proven same-subnet
    # move. Other hosts in that subnet stay outside the original /32 ACL.
    lease "$old" 21 192.168.40.1
    sed -E "s@^OVERSEAS_ADMIN_ALLOWED_NETWORKS=.*@OVERSEAS_ADMIN_ALLOWED_NETWORKS=$same/32@" \
        "$fixture/rc4-admin-fixed" > "$fixture/rc4-admin-strict"
    install -m 0600 "$fixture/rc4-admin-strict" "$config/admin-v2.env"
    systemctl restart "$admin"
    wait_until 8 listener "$old"
    [[ $(lan_status "$old" 192.168.40.1) == 403 ]]
    lease "$same" 21 192.168.40.1
    wait_until 8 login_at "$same"
    absent listener "$old"
    [[ $(lan_status "$same" 192.168.40.1) == 403 ]]
    cmp "$config/admin-v2.env" "$fixture/rc4-admin-strict"

    # A /32 for the old management peer does not authorize the new bind.
    lease "$old" 21 192.168.40.1
    sed -E 's@^OVERSEAS_ADMIN_ALLOWED_NETWORKS=.*@OVERSEAS_ADMIN_ALLOWED_NETWORKS=192.168.40.1/32@' \
        "$fixture/rc4-admin-fixed" > "$fixture/rc4-admin-strict"
    install -m 0600 "$fixture/rc4-admin-strict" "$config/admin-v2.env"
    systemctl restart "$admin"
    wait_until 8 listener "$old"
    [[ $(lan_status "$old" 192.168.40.1) == 200 ]]
    lease "$same" 21 192.168.40.1
    wait_until 8 absent listener "$old"
    absent listener "$same"
    absent lan_status "$same" 192.168.40.1
    login_at 127.0.0.1
    cmp "$config/admin-v2.env" "$fixture/rc4-admin-strict"
    echo 'PASS strict /32 ACL permits only specifically authorized replacement or falls back to loopback'
    # Exercise cleanup while all three temporary network objects exist.
    ip link show dev rc4lan >/dev/null
    test -e /run/systemd/network/05-rc4-test-lan.network
    ip netns list | awk '$1=="rc4-dhcp" { found=1 } END { exit !found }'
    remove_lan_fixture
    echo 'PASS cleanup removed a live fixture interface, namespace and networkd file'
    ;;
rc4-stage-cold-dhcp)
    install -m 0600 "$fixture/rc4-admin-fixed" "$config/admin-v2.env"
    lease "$old" 21 192.168.40.1
    systemctl restart "$admin"
    wait_until 8 login_at "$old"
    stable_files > "$fixture/rc4-before.sha256"
    cat > /etc/systemd/system/qual-rc4-cold-lease.service <<'EOF'
[Unit]
After=systemd-networkd.service
Before=overseas-cache-admin.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/bash /home/qualification/rc4-network.sh rc4-cold-lease

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable qual-rc4-cold-lease.service
    ;;
rc4-cold-lease)
    lease "$same" 21 192.168.40.1
    ;;
rc4-verify-cold-dhcp)
    wait_until 45 systemctl is-active --quiet qual-rc4-cold-lease.service
    wait_until 15 systemctl is-active --quiet "$admin"
    dhcp_done=$(systemctl show --value -p ExecMainExitTimestampMonotonic qual-rc4-cold-lease.service)
    admin_started=$(systemctl show --value -p ExecMainStartTimestampMonotonic "$admin")
    [[ $dhcp_done =~ ^[1-9][0-9]*$ && $admin_started =~ ^[1-9][0-9]*$ ]]
    (( dhcp_done < admin_started ))
    journalctl -b -u "qual-rc4-dhcp@$same.service" --no-pager --grep 'DHCPACK' | grep -F "DHCPACK(rc4peer) $same"
    wait_until 8 listener "$same"
    absent listener "$old"
    [[ $(lan_status "$same" 192.168.40.1) == 200 ]]
    login_at 127.0.0.1
    stable_files | cmp "$fixture/rc4-before.sha256" -
    systemctl disable --now qual-rc4-cold-lease.service
    rm /etc/systemd/system/qual-rc4-cold-lease.service
    systemctl daemon-reload
    dns_hosts both
    wait_until 38 health
    measure rc4-cold-dhcp
    echo 'PASS cold boot received the replacement DHCP lease before Admin started and retained ACL and TLS'
    ;;
rc4-config-service-intent)
    dns_hosts both
    local_session
    systemctl stop nginx
    local_config | jq -e '.ok' >/dev/null
    "$ops" doctor --json >/dev/null
    absent systemctl is-active --quiet nginx
    submit_config 'invalid/channel' | jq -e '.ok == false' >/dev/null
    absent systemctl is-active --quiet nginx
    assert_clear
    validation_hook
    stable_files > "$fixture/rc4-before.sha256"
    submit_config rc4-qualification-invalid | jq -e '.ok == false' >/dev/null
    [[ $(systemctl show --value -p ActiveState nginx) == inactive ]]
    assert_clear
    stable_files | cmp "$fixture/rc4-before.sha256" -
    install -d /etc/systemd/system/nginx.service.d
    cat > /etc/systemd/system/nginx.service.d/qualification-reload.conf <<'EOF'
[Service]
ExecReload=
ExecReload=/bin/false
EOF
    systemctl daemon-reload
    submit_config rc4-qualification-reload-failure | jq -e '.ok == false' >/dev/null
    [[ $(systemctl show --value -p ActiveState nginx) == inactive ]]
    assert_clear
    stable_files | cmp "$fixture/rc4-before.sha256" -
    rm /etc/systemd/system/nginx.service.d/qualification-reload.conf
    systemctl daemon-reload
    submit_config rc4-qualification-valid | jq -e '.ok' >/dev/null
    health
    assert_clear
    local_config | jq -e '.config.channelId == "rc4-qualification-valid"' >/dev/null
    journalctl -b -u overseas-cache-nginx-check -u overseas-cache-config --no-pager \
        --grep 'Qualification:|event=nginx-(check|start|stop|reload)'
    measure rc4-config-service-intent
    echo 'PASS manual stop, read, invalid input, rejected candidate, failed reload, and authorized successful start'
    ;;
rc4-online-start-recovery)
    dns_hosts both
    local_session
    systemctl stop nginx
    nginx_stopped
    stable_files > "$fixture/rc4-before.sha256"
    boot=$(cat /proc/sys/kernel/random/boot_id)
    install -d /etc/systemd/system/nginx.service.d
    cat > /etc/systemd/system/nginx.service.d/qualification-hold-start.conf <<'EOF'
[Service]
ExecStartPre=/bin/bash /etc/qual-boot/rc4-hold-start
EOF
    cat > "$fixture/rc4-hold-start" <<'EOF'
#!/usr/bin/env bash
set -eu
while [[ ! -e /run/qual-rc4-fail-start ]]; do
    sleep 0.2
done
exit 1
EOF
    cat > /etc/systemd/system/nginx.service.d/qualification-refuse-stop.conf <<'EOF'
[Unit]
RefuseManualStop=yes
EOF
    systemctl daemon-reload
    submit_config rc4-qualification-online-interrupted </dev/null > "$fixture/rc4-online-response" 2>&1 &
    wait_until 18 test -s "$config/backups/pending-start"
    wait_until 10 bash -c '[[ $(systemctl show --value -p SubState nginx.service) == start-pre ]]'
    [[ ! -e $config/backups/pending ]]
    cp "$config/backups/pending-start" "$fixture/rc4-marker-before-stop"
    stable_files | cmp "$fixture/rc4-before.sha256" -
    systemctl kill --signal=SIGKILL --kill-who=main overseas-cache-config.service
    wait_until 10 bash -c '[[ $(systemctl show --value -p MainPID overseas-cache-config.service) == 0 ]]'
    measure rc4-start-intent-helper-killed
    # The actual systemd stop job is refused while the saved intent exists.
    if bash "$package/scripts/install-admin.sh" recover > "$fixture/rc4-recovery-refused" 2>&1; then
        echo 'Online recovery cleared stop intent despite a refused stop' >&2
        exit 1
    fi
    grep -F 'event=nginx-stop result=restore-failed' "$fixture/rc4-recovery-refused"
    cmp "$fixture/rc4-marker-before-stop" "$config/backups/pending-start"
    [[ ! -e $config/backups/pending ]]
    stable_files | cmp "$fixture/rc4-before.sha256" -
    flock -n "$history/install.lock" true
    flock -n "$config/.config.lock" true
    rm /etc/systemd/system/nginx.service.d/qualification-refuse-stop.conf
    systemctl daemon-reload
    touch /run/qual-rc4-fail-start
    wait_until 8 bash -c '[[ $(systemctl show --value -p SubState nginx.service) == auto-restart ]]'
    measure rc4-start-intent-auto-restart
    bash "$package/scripts/install-admin.sh" recover
    nginx_stopped
    assert_clear
    rm /etc/systemd/system/nginx.service.d/qualification-hold-start.conf /run/qual-rc4-fail-start
    systemctl daemon-reload
    retry_count=$(systemctl show --value -p NRestarts nginx.service)
    # An uncancelled retry would now start the real Nginx configuration.
    sleep 22
    nginx_stopped
    [[ $(systemctl show --value -p NRestarts nginx.service) == "$retry_count" ]]
    [[ $(cat /proc/sys/kernel/random/boot_id) == "$boot" ]]
    absent health
    stable_files | cmp "$fixture/rc4-before.sha256" -
    assert_clear
    measure rc4-start-intent-restored
    echo 'PASS same-boot interrupted pending-start, refused stop retention and auto-restart cancellation'
    ;;
rc4-stage-interrupted-install)
    stable_files > "$fixture/rc4-before.sha256"
    systemctl stop nginx qual-rc4-dns.service
    systemctl --no-block start nginx
    wait_until 37 nginx_retried
    fixture_package=$(mktemp -d)
    cp -a "$package/." "$fixture_package/"
    printf '\n# isolated interrupted candidate\n' >> "$fixture_package/nginx/sites-available/overseas-cache"
    mkdir -p rc4-install-hook
    cat > rc4-install-hook/systemctl <<'EOF'
#!/usr/bin/env bash
if [[ $1 == daemon-reload && -s /var/lib/overseas-cache-installer/pending-install ]]; then
    sync
    kill -KILL "$PPID"
    exit 137
fi
exec /usr/bin/systemctl "$@"
EOF
    chmod +x rc4-install-hook/systemctl
    code=0
    PATH=/home/qualification/rc4-install-hook:$PATH bash "$fixture_package/scripts/install-admin.sh" || code=$?
    [[ $code == 137 && -s $history/pending-install ]]
    grep -q 'isolated interrupted candidate' /etc/nginx/sites-available/overseas-cache
    rm -rf -- "$fixture_package"
    measure rc4-install-killed-during-auto-retry
    ;;
rc4-recover-install-dns)
    verify_combination install 4
    ;;
rc4-stage-interrupted-config)
    stable_files > "$fixture/rc4-before.sha256"
    local_session
    systemctl stop nginx
    validation_hook
    submit_config rc4-qualification-interrupted </dev/null > "$fixture/rc4-interrupted-response" 2>&1 &
    wait_until 20 test -f /run/qual-rc4-validation-hit
    [[ -s $config/backups/pending ]]
    systemctl is-active --quiet nginx
    grep -qF rc4-qualification-interrupted "$config/settings.conf"
    systemctl stop qual-rc4-dns.service
    sync
    measure rc4-config-interrupted-after-start
    ;;
rc4-recover-config-dns)
    verify_combination config 17
    ;;
rc4-cleanup)
    rm -f /etc/systemd/system/overseas-cache-nginx-check.service.d/qualification.conf
    systemctl daemon-reload
    install -m 0600 "$fixture/rc4-admin-original" "$config/admin-v2.env"
    systemctl restart "$admin"
    systemctl stop qual-rc4-dns.service
    [[ $(systemctl show --value -p ActiveState qual-rc4-dns.service) == inactive ]]
    cp "$fixture/rc4-hosts-original" /etc/hosts
    cp "$fixture/rc4-nsswitch-original" /etc/nsswitch.conf
    cp -aT --remove-destination "$fixture/rc4-resolv-original" /etc/resolv.conf
    cmp "$fixture/rc4-hosts-original" /etc/hosts
    cmp "$fixture/rc4-nsswitch-original" /etc/nsswitch.conf
    if [[ -L $fixture/rc4-resolv-original ]]; then
        [[ -L /etc/resolv.conf && $(readlink /etc/resolv.conf) == "$(readlink "$fixture/rc4-resolv-original")" ]]
    else
        [[ ! -L /etc/resolv.conf ]]
        cmp "$fixture/rc4-resolv-original" /etc/resolv.conf
    fi
    remove_lan_fixture
    cmp "$config/admin-v2.env" "$fixture/rc4-admin-original"
    wait_until 12 login_at 127.0.0.1
    health
    assert_clear
    echo 'PASS guest cleanup removed LAN fixture and restored Admin, resolver and healthy services'
    ;;
*) exit 2 ;;
esac
