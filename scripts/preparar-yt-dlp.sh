#!/usr/bin/env bash
set -euo pipefail

# Pin the standalone Linux binary used by the background function.
version=2026.12.12
checksum=57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a
directory=node_modules/.musicas-bin
mkdir -p "$directory"
curl --fail --location --retry 2 --max-time 90 \
  "https://github.com/yt-dlp/yt-dlp/releases/download/$version/yt-dlp_linux" \
  --output "$directory/yt-dlp"
printf '%s  %s\n' "$checksum" "$directory/yt-dlp" | sha256sum --check --status
chmod 755 "$directory/yt-dlp"
