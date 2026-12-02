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
    printf 'sample=%s boot_id=%s uptime=%s pending_install=%s pending_config=%s\n' \
        "$1" "$(cat /proc/sys/kernel/random/boot_id)" "$(cut -d' ' -f1 /proc/uptime)" \
        "$(test ! -e "$history/pending-install" && echo no || echo yes)" \
        "$(test ! -e "$config/backups/pending" && echo no || echo yes)"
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
health() { curl --noproxy '*' -fsS --max-time 3 http://127.0.0.1:23334/healthz >/dev/null; }
listener() { ss -H -4 -ltn 'sport = :23000' | awk -v target="$1:23000" '$4 == target { found=1 } END { exit !found }'; }
dns_hosts() {
    local mode=$1
    : > "$fixture/rc4-hosts"
    if [[ $mode == origin || $mode == both ]]; then printf '%s webcoder.atum.live\n' "$origin_ip" >> "$fixture/rc4-hosts"; fi
    if [[ $mode == cdn || $mode == both ]]; then printf '%s webcodercdn.atum.live\n' "$origin_ip" >> "$fixture/rc4-hosts"; fi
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
    if ! ip link show rc4lan >/dev/null 2>&1; then
        ip netns add rc4-dhcp
        ip link add rc4lan type veth peer name rc4peer
        ip link set rc4peer netns rc4-dhcp
        ip link set rc4lan up
        ip -n rc4-dhcp link set rc4peer up
    fi
    ip -n rc4-dhcp -4 addr flush dev rc4peer
    ip -4 addr flush dev rc4lan scope global
    ip -n rc4-dhcp addr add "$server_address/$prefix" dev rc4peer
    systemctl start qual-rc4-dhcp@"$address".service
    # Do not let the distro DHCP hook replace the guest's default route or SSH DNS.
    timeout --kill-after=3s 30s dhclient -4 -1 -d -sf "$fixture/rc4-dhclient" \
        -pf /run/qual-rc4-client.pid -lf /run/qual-rc4-lease rc4lan > /run/qual-rc4-dhclient.log 2>&1 &
    local pid=$!
    local status=0
    wait_until 18 bash -c 'ip -j -4 addr show dev rc4lan | jq -e --arg ip "$1" '\''.[] | .addr_info[] | .local == $ip'\'' >/dev/null' _ "$address" || status=$?
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    systemctl stop qual-rc4-dhcp@"$address".service
    (( status == 0 )) || { cat /run/qual-rc4-dhclient.log; return "$status"; }
    grep -F "DHCPACK of $address" /run/qual-rc4-dhclient.log
    ip -j -4 addr show dev rc4lan | jq -e --arg ip "$address" --argjson prefix "$prefix" \
        'any(.[0].addr_info[]; .local == $ip and .prefixlen == $prefix)'
    rm -f /run/qual-rc4-lease
}

case "$1" in
rc4-prepare-rc3)
    [[ $(. /etc/os-release; printf '%s' "$VERSION_ID") == 22.04 ]]
    apt-get install -y --no-install-recommends dnsmasq-base isc-dhcp-client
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
    rm /etc/resolv.conf
    printf 'nameserver 127.0.0.153\noptions timeout:1 attempts:1\n' > /etc/resolv.conf
    cat > /etc/systemd/system/qual-rc4-dns.service <<'EOF'
[Service]
ExecStartPre=/usr/sbin/ip addr replace 127.0.0.153/32 dev lo
ExecStart=/usr/sbin/dnsmasq --keep-in-foreground --conf-file=/dev/null --no-resolv --no-hosts --bind-interfaces --listen-address=127.0.0.153 --addn-hosts=/etc/qual-boot/rc4-hosts
EOF
    cat > /etc/systemd/system/qual-rc4-dhcp@.service <<'EOF'
[Service]
ExecStart=/usr/sbin/ip netns exec rc4-dhcp /usr/sbin/dnsmasq --keep-in-foreground --conf-file=/dev/null --port=0 --interface=rc4peer --bind-interfaces --dhcp-authoritative --leasefile-ro --dhcp-range=%i,%i,2m
EOF
    cat > "$fixture/rc4-dhclient" <<'EOF'
#!/usr/bin/env bash
set -eu
[[ $interface == rc4lan ]]
case "$reason" in
    BOUND|RENEW|REBIND|REBOOT)
        case "$new_subnet_mask" in 255.255.248.0) prefix=21;; *) exit 1;; esac
        ip -4 addr flush dev rc4lan scope global
        ip addr add "$new_ip_address/$prefix" dev rc4lan
        ;;
esac
EOF
    chmod 0755 "$fixture/rc4-dhclient"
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
    ;;
rc4-verify-cold-start)
    wait_until 40 failed_nginx
    wait_until 40 nginx_retried
    # No newly initiated external connections are allowed during these checks.
    uplink=$(ip -4 route show default | awk 'NR==1 {print $5}')
    [[ -n $uplink && $uplink != lo ]]
    iptables -I OUTPUT -o "$uplink" -m conntrack --ctstate NEW -j REJECT
    trap 'iptables -D OUTPUT -o "$uplink" -m conntrack --ctstate NEW -j REJECT' EXIT
    dns_hosts none
    login_at 127.0.0.1
    absent health
    before=$(jq -r .generatedAt /run/overseas-cache-diagnostics/status.json)
    wait_until 20 bash -c 'jq -e --arg before "$1" '\''.generatedAt != $before'\'' /run/overseas-cache-diagnostics/status.json >/dev/null' _ "$before"
    measure rc4-offline-cold-start
    for mode in origin cdn; do
        dns_hosts "$mode"
        if [[ $mode == origin ]]; then waiting=webcodercdn.atum.live; else waiting=webcoder.atum.live; fi
        wait_until 20 bash -c 'journalctl -b -u nginx --since "12 seconds ago" --no-pager --grep "host not found in upstream" | grep -Fq "$1:443"' _ "$waiting"
        absent health
        measure "rc4-$mode-only"
    done
    start=$SECONDS
    dns_hosts both
    wait_until 32 health
    printf 'elapsed_recovery_seconds=%s\n' "$((SECONDS-start))"
    measure rc4-dns-recovered
    systemctl stop nginx
    sleep 12
    [[ $(systemctl show -p ActiveState --value nginx.service) == inactive ]]
    absent health
    bash "$package/scripts/install-admin.sh"
    health
    measure rc4-upgraded-from-inactive
    echo 'PASS offline Admin and diagnostics, separate Origin/CDN failures, DNS recovery, manual-stop semantics, and inactive installation'
    ;;
rc4-management)
    lease "$old" 21 192.168.40.1
    wait_until 8 login_at "$old"
    lease "$same" 21 192.168.40.1
    wait_until 8 login_at "$same"
    absent listener "$old"
    lease "$cross" 21 192.168.48.1
    wait_until 8 absent listener "$same"
    absent listener "$cross"
    login_at 127.0.0.1
    lease "$same" 21 192.168.40.1
    ip link add rc4other type dummy
    ip addr add 192.168.43.85/21 dev rc4other
    ip link set rc4other up
    systemctl restart "$admin"
    wait_until 8 login_at 127.0.0.1
    absent listener "$same"
    absent listener 192.168.43.85
    ip link del rc4other
    wait_until 8 login_at "$same"
    cmp "$config/admin-v2.env" "$fixture/rc4-admin-fixed"
    journalctl -b -u "$admin" --no-pager --grep 'event=management-binding'
    "$ops" doctor --json | jq -e 'any(.checks[]; .id == "management-loopback" and .state == "PASS")'
    measure rc4-dhcp-migration-and-fallback
    install -m 0600 "$fixture/rc4-admin-original" "$config/admin-v2.env"
    systemctl restart "$admin"
    systemctl stop qual-rc4-dns.service
    cp "$fixture/rc4-hosts-original" /etc/hosts
    cp "$fixture/rc4-nsswitch-original" /etc/nsswitch.conf
    rm /etc/resolv.conf
    cp -a "$fixture/rc4-resolv-original" /etc/resolv.conf
    ip link del rc4lan
    ip netns del rc4-dhcp
    echo 'PASS real DHCP same-subnet and cross-subnet leases, ambiguous interface fallback, and unchanged TLS/ACL settings'
    ;;
*) exit 2 ;;
esac
