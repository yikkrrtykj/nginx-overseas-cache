#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
action=${1:-}
case "$action" in --plan|--apply) ;; *) die 'usage: prepare-nginx.sh --plan | --apply';; esac
[[ $# == 1 ]] || die 'unexpected arguments'
. /usr/lib/os-release
[[ $ID == ubuntu && $VERSION_ID == 22.04 ]] || die 'this migration profile is for Ubuntu 22.04 (Jammy)'
arch=$(dpkg --print-architecture)
[[ $arch == amd64 || $arch == arm64 ]] || die 'supported architecture is amd64 or arm64'
apt-cache policy nginx
version=$(nginx -v 2>&1 || true)
printf '%s\n' "Installed binary: $version" \
    'Jammy preparation uses the signed nginx.org stable repository with a dedicated key and source.' \
    'Review the nginx package transition and preserve /etc/nginx using the approved maintenance window.'
[[ $action == --apply ]] || exit 0
[[ $EUID == 0 ]] || die 'the operator must explicitly authorize this change as root'
for dependency in apt-get apt-cache curl gpg tar sha256sum systemctl flock runuser; do
    command -v "$dependency" >/dev/null || die "missing $dependency; install Ubuntu prerequisites first"
done
exec 8>/run/overseas-cache-nginx-preparation.lock
flock -n 8 || die 'another Nginx preparation is active'
if [[ -d /etc/nginx ]] && command -v nginx >/dev/null; then nginx -t -q || die 'fix the preexisting Nginx configuration first'; fi

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
chmod 0755 "$scratch"
export GNUPGHOME=$scratch/gnupg
install -d -m 0700 "$GNUPGHOME"
keyring=/usr/share/keyrings/overseas-cache-nginx.gpg
sources=/etc/apt/sources.list.d/overseas-cache-nginx.list
curl --fail --silent --show-error --proto '=https' --max-time 30 \
    https://nginx.org/keys/nginx_signing.key > "$scratch/key"
gpg --batch --import "$scratch/key" >/dev/null 2>&1
# Export only the primary signing fingerprints published by NGINX:
# https://docs.nginx.com/nginx-one-console/agent/install-upgrade/install-from-oss-repo/
approved=(
    8540A6F18833A80E9C1653A42FD21310B49F6B46
    573BFD6B3D8FBC641079A6ABABF5BD827BD9BF62
    9E9BE90EACBCDE69FE9B204CBCDCD8A38D88A2B3
)
gpg --batch --with-colons --list-keys > "$scratch/keys"
awk -F: '$1=="pub"{primary=1;next} $1=="sub"{primary=0} $1=="fpr"&&primary{print $10;primary=0}' \
    "$scratch/keys" > "$scratch/fingerprints"
for fingerprint in "${approved[@]}"; do
    if grep -Fx "$fingerprint" "$scratch/fingerprints" >/dev/null; then
        gpg --batch --export "$fingerprint" >> "$scratch/keyring"
    fi
done
[[ -s $scratch/keyring ]] || die 'no pinned nginx.org signing key was found'
printf 'deb [arch=%s signed-by=%s] https://nginx.org/packages/ubuntu jammy nginx\n' "$arch" "$keyring" > "$scratch/source"
for entry in "$keyring:$scratch/keyring" "$sources:$scratch/source"; do
    destination=${entry%%:*}
    if [[ -L $destination ]] || { [[ -e $destination ]] && ! cmp -s "$destination" "${entry#*:}"; }; then
        die "existing file differs: $destination"
    fi
done

backup=$(mktemp -d /var/backups/overseas-cache-nginx.XXXXXX)
if [[ -d /etc/nginx ]]; then
    tar -C /etc -cpf "$backup/nginx.tar" nginx
    tar -tf "$backup/nginx.tar" > /dev/null
    (cd "$backup"; sha256sum nginx.tar > SHA256SUMS; sha256sum -c SHA256SUMS)
fi
dpkg-query -W -f='${Package} ${Version}\n' 'nginx*' 'libnginx-mod-*' > "$backup/packages.txt" 2>/dev/null || true
printf 'Protected configuration and package inventory: %s\n' "$backup"
[[ -e $keyring ]] || install -m 0644 "$scratch/keyring" "$keyring"
[[ -e $sources ]] || install -m 0644 "$scratch/source" "$sources"
apt-get -o APT::Update::Error-Mode=any update
target=$(apt-cache madison nginx | awk -F '|' '$3 ~ /https:\/\/nginx\.org\/packages\/ubuntu jammy\/nginx/ && !seen++ {gsub(/[ \t]/,"",$2); print $2}')
[[ -n $target ]] || die 'authenticated nginx.org Jammy metadata did not advertise nginx'
dpkg --compare-versions "$target" ge 1.19.3 || die 'official Jammy package does not meet the minimum version'
uri=$(apt-get --print-uris download "nginx=$target")
[[ $uri == "'https://nginx.org/packages/ubuntu/"* ]] ||
    die 'apt selected a package from a different source; review local pinning'
options=(-o Dpkg::Options::=--force-confold --no-install-recommends)
apt-get -s "${options[@]}" install "nginx=$target" > "$backup/apt-plan.txt"
cat "$backup/apt-plan.txt"
# Standard Jammy nginx-core ships unused ABI-specific modules on a clean host.
# Permit removal only after the existing effective config passes without them.
modules=0
while read -r command package _; do
    [[ $command == Remv ]] || continue
    case ${package%%:*} in
        nginx|nginx-common|nginx-core|nginx-full|nginx-light|nginx-extras) ;;
        libnginx-mod-http-geoip2|libnginx-mod-http-image-filter|libnginx-mod-http-xslt-filter|libnginx-mod-mail|libnginx-mod-stream|libnginx-mod-stream-geoip2)
            modules=1 ;;
        *) die 'package plan would remove an unrelated package or additional module' ;;
    esac
done < "$backup/apt-plan.txt"

config=/etc/nginx/nginx.conf
if (( modules )); then
    [[ -f $config && ! -L $config ]] || die 'unsupported Nginx main configuration type'
    sed -E '/^[[:space:]]*include[[:space:]]+\/etc\/nginx\/modules-enabled\/\*\.conf[[:space:]]*;([[:space:]]*(#.*)?)$/d' "$config" > "$scratch/without-modules.conf"
    if ! nginx -Tq -c "$scratch/without-modules.conf" > "$scratch/no-modules.txt" 2>"$scratch/no-modules.err" ||
        grep -Eq '(^|[[:space:];}])load_module[[:space:]]' "$scratch/no-modules.txt"; then
        die 'existing sites require distribution modules; no package change made'
    fi
    # Leave other includes and enabled sites intact. A verified config archive
    # predating this change is available even if dpkg is interrupted.
    cat "$scratch/without-modules.conf" > "$config"
fi
if ! DEBIAN_FRONTEND=noninteractive apt-get -y "${options[@]}" install "nginx=$target"; then
    die "Nginx package transition did not complete. Inspect dpkg and the protected backup at $backup"
fi

getent passwd www-data >/dev/null || die 'www-data worker account is absent'
for dir in /etc/nginx/conf.d /etc/nginx/sites-available /etc/nginx/sites-enabled; do
    [[ -d $dir ]] || install -d -m 0755 "$dir"
done
[[ -d /var/cache/nginx ]] || install -d -m 0750 -o root -g www-data /var/cache/nginx
runuser -u www-data -- test -x /var/cache/nginx || die 'correct cache parent traversal using the protected backup and site policy'
created_include=0
config=/etc/nginx/nginx.conf
[[ -f $config && ! -L $config ]] || die 'unsupported Nginx main configuration type'
# Retain existing include locations and require a conventional, top-level
# worker directive rather than editing an unfamiliar site layout.
workers=$(awk '/^[[:space:]]*user[[:space:]]+/ {count++} END {print count+0}' "$config")
[[ $workers == 1 ]] || die 'review the worker directive in nginx.conf'
sed -E 's/^([[:space:]]*)user[[:space:]]+(nginx|www-data)([[:space:]]+www-data)?[[:space:]]*;([[:space:]]*(#.*)?)$/\1user www-data;\4/' "$config" > "$scratch/main"
grep -Eq '^[[:space:]]*user[[:space:]]+www-data[[:space:]]*;' "$scratch/main" ||
    die 'existing worker identity is site-specific; review before applying'
if ! grep -Eq '^[[:space:]]*include[[:space:]]+/etc/nginx/conf.d/\*\.conf[[:space:]]*;' "$scratch/main"; then
    die 'Nginx main configuration must include /etc/nginx/conf.d/*.conf within http'
fi
if ! grep -Eq '^[[:space:]]*include[[:space:]]+/etc/nginx/sites-enabled/\*[[:space:]]*;' "$scratch/main"; then
    stage_marker=/etc/nginx/conf.d/zz-overseas-cache-sites.conf
    printf 'include /etc/nginx/sites-enabled/*;\n' > "$scratch/include"
    [[ ! -L $stage_marker ]] || die 'refusing to replace a symlink'
    if [[ -e $stage_marker ]]; then cmp -s "$stage_marker" "$scratch/include" || die 'existing site include differs'
    else install -m 0644 "$scratch/include" "$stage_marker"; created_include=1; fi
else
    stage_marker=
fi
cp -p "$config" "$scratch/original"
if ! cmp -s "$scratch/main" "$config"; then
    cat "$scratch/main" > "$config"
fi
if ! nginx -t -q; then
    cp -p "$scratch/original" "$config"
    if (( created_include )); then
        rm -f -- "$stage_marker"
    fi
    die "Nginx configuration did not validate; use the protected backup and review the package transition"
fi
systemctl enable nginx
if systemctl is-active --quiet nginx; then
    systemctl reload nginx
else
    systemctl start nginx
fi
systemctl is-active --quiet nginx
nginx -v
printf 'Nginx ready. Protected configuration and package inventory: %s\n' "$backup"
