#!/usr/bin/env bash
# Brings up the three file servers the file trees talk to - SMB, FTP and SFTP - in the local
# Docker engine, with the same folder seeded in each, so the three trees can be compared side
# by side.
#
#   ./file-servers.sh up      start and seed (default)
#   ./file-servers.sh down    remove the containers
#
# The Docker CLI here is pointed at a remote context by default; the flag below keeps the
# stands in the local engine and leaves the active context alone.
set -euo pipefail

cd "$(dirname "$0")"

DOCKER_CONTEXT="${DOCKER_CONTEXT:-desktop-linux}"
docker_() { docker -c "$DOCKER_CONTEXT" "$@"; }

SMB_NAME=airdb-live-smb-1
FTP_NAME=tmp-ftp-1
SSH_NAME=reg-ssh
FTP_PORT=59231
SSH_PORT=59222

seed() {
    root="$1"
    mkdir -p "$root/docs/sql" "$root/logs" "$root/scripts" "$root/images" "$root/empty"
    printf '# Demo share\n\nThis folder is served by the file tree.\n' > "$root/readme.md"
    printf 'select 1;\nselect now();\n' > "$root/docs/sql/dump.sql"
    printf 'notes for the demo\n' > "$root/notes.txt"
    printf '#!/bin/sh\necho deploy\n' > "$root/scripts/deploy.sh"
    printf '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>\n' > "$root/images/dot.svg"
    printf '2026-11-30 08:00 INFO started\n2026-11-30 08:01 INFO ready\n' > "$root/logs/app-2026-11-30.log"
    printf 'hidden by default\n' > "$root/.hidden-config"
    chmod 644 "$root/readme.md" "$root/notes.txt" "$root/.hidden-config"
    chmod 755 "$root/scripts/deploy.sh"
}

up() {
    docker_ compose up -d smb

    docker_ rm -f "$FTP_NAME" >/dev/null 2>&1 || true
    docker_ run -d --name "$FTP_NAME" \
        -p "$FTP_PORT:21" -p 59301-59309:59301-59309 \
        -e FTP_USER=airdb -e FTP_PASS=airdb \
        -e PASV_ADDRESS=127.0.0.1 -e PASV_MIN_PORT=59301 -e PASV_MAX_PORT=59309 \
        fauria/vsftpd >/dev/null

    docker_ rm -f "$SSH_NAME" >/dev/null 2>&1 || true
    docker_ run -d --name "$SSH_NAME" \
        -p "$SSH_PORT:2222" \
        -e PASSWORD_ACCESS=true -e USER_NAME=airdb -e USER_PASSWORD=airdb \
        -e SUDO_ACCESS=false -e PUID=1000 -e PGID=1000 \
        linuxserver/openssh-server >/dev/null

    echo "waiting for the servers to answer..."
    sleep 10

    docker_ exec -u 1000 "$SMB_NAME" sh -c "$(declare -f seed); seed /share"
    docker_ exec -u ftp "$FTP_NAME" sh -c "$(declare -f seed); seed /home/vsftpd/airdb"
    docker_ exec -u 1000 "$SSH_NAME" sh -c "$(declare -f seed); seed /config"

    cat <<INFO

file servers are up (local engine, context $DOCKER_CONTEXT):

  SMB  127.0.0.1:59445  share "share", domain WORKGROUP, airdb/airdb
  FTP  127.0.0.1:$FTP_PORT  airdb/airdb
  SSH  127.0.0.1:$SSH_PORT  airdb/airdb

INFO
}

down() {
    docker_ rm -f "$FTP_NAME" "$SSH_NAME" >/dev/null 2>&1 || true
    docker_ compose rm -sf smb >/dev/null 2>&1 || true
    echo "file servers removed"
}

case "${1:-up}" in
    up) up ;;
    down) down ;;
    *) echo "usage: $0 [up|down]" >&2; exit 1 ;;
esac
