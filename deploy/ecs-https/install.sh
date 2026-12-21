#!/usr/bin/env bash
set -euo pipefail

source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
gateway=/etc/frp-panel
caddy=/usr/local/bin/frp-panel-caddy
exec 9>/run/lock/lineweb-https.lock
flock -x 9

backup=$(mktemp -d /root/lineweb-https-backup.XXXXXXXX)
cp -a "$gateway/Caddyfile" "$backup/Caddyfile"
if [[ -d "$gateway/ecs-https" ]]; then
    cp -a "$gateway/ecs-https" "$backup/ecs-https"
fi
install -d -m 0750 -o root -g frp-panel "$gateway/ecs-https"
for file in assets.py portal.js portal.json portal.css routes.caddy sites.caddy; do
    install -m 0640 -o root -g frp-panel "$source_dir/$file" "$gateway/ecs-https/$file"
done

install -d -m 0750 -o root -g frp-panel "$gateway/ecs-https/manual"
for file in index.html llms.txt llms-full.txt; do
    install -m 0640 -o root -g frp-panel "$source_dir/$file" "$gateway/ecs-https/manual/$file"
done

candidate=$(mktemp "$gateway/Caddyfile.candidate.XXXXXXXX")
python3 - "$gateway/Caddyfile" "$candidate" <<'PY'
from pathlib import Path
import sys

current, candidate = map(Path, sys.argv[1:])
content = current.read_text()
import_line = "\t\timport /etc/frp-panel/ecs-https/routes.caddy"
if import_line not in content:
    start_marker = "\t\thandle {\n\t\t\theader {\n"
    end_marker = "\n\t}\n}\n"
    if content.count(start_marker) != 1 or not content.endswith(end_marker):
        raise SystemExit("Existing gateway layout differs from the expected FRP and MCSM configuration")
    head, tail = content.split(start_marker, 1)
    if "\t\thandle_path /mcsm-node/*" not in head or "/auth/verify" not in tail:
        raise SystemExit("Existing management routes could not be identified")
    content = head + import_line + end_marker
sites_import = "\nimport /etc/frp-panel/ecs-https/sites.caddy\n"
if sites_import not in content:
    content = content.rstrip() + sites_import
candidate.write_text(content)
PY

# Load the same variables systemd provides. Keep credential values out of terminal output.
set -a
source "$gateway/panel.env"
set +a
if ! "$caddy" validate --config "$candidate" --adapter caddyfile >"$backup/validation.log" 2>&1; then
    rm -f -- "$candidate"
    printf 'Caddy validation failed. See %s/validation.log\n' "$backup" >&2
    exit 1
fi

install -m 0644 "$source_dir/lineweb-portal-assets.service" /etc/systemd/system/lineweb-portal-assets.service
systemctl daemon-reload
systemctl enable lineweb-portal-assets.service
systemctl restart lineweb-portal-assets.service
chown root:frp-panel "$candidate"
chmod 0640 "$candidate"
mv -f -- "$candidate" "$gateway/Caddyfile"

if ! systemctl restart frp-panel || ! curl -fsS --retry 3 --retry-connrefused --max-time 10 \
    --connect-to "$FRP_PANEL_HOST:443:127.0.0.1:443" "https://$FRP_PANEL_HOST/api/health" >/dev/null; then
    cp -a "$backup/Caddyfile" "$gateway/Caddyfile"
    if [[ -d "$backup/ecs-https" ]]; then
        cp -a "$backup/ecs-https/." "$gateway/ecs-https/"
        systemctl restart lineweb-portal-assets.service
    fi
    systemctl restart frp-panel
    printf 'Gateway restored from %s\n' "$backup" >&2
    exit 1
fi
printf 'Gateway active. Backup: %s\n' "$backup"
