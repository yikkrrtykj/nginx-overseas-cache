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
    absent bash "$staged/scripts/install-admin.sh"
    rm -rf -- "$staged"
    [[ $before == "$(sha256sum "$config/admin-v2.env" "$config/settings.conf" "$fixture/admin.crt" "$fixture/admin.key")" ]]
    [[ $(systemctl show -p ActiveState --value nginx.service) == inactive && ! -e $history/pending-install ]]
    login_at 127.0.0.1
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
    install -m 0600 "$fixture/rc4-admin-original" "$config/admin-v2.env"
    systemctl restart "$admin"
    systemctl stop qual-rc4-dns.service
    cp "$fixture/rc4-hosts-original" /etc/hosts
    cp "$fixture/rc4-nsswitch-original" /etc/nsswitch.conf
    rm /etc/resolv.conf
    cp -a "$fixture/rc4-resolv-original" /etc/resolv.conf
    ip link del rc4lan
    ip netns del rc4-dhcp
    rm /run/systemd/network/05-rc4-test-lan.network
    networkctl reload
    echo 'PASS real DHCP same-subnet and cross-subnet leases, ambiguous interface fallback, and unchanged TLS/ACL settings'
    ;;
*) exit 2 ;;
esac
