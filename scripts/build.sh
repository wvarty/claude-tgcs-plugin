#!/bin/sh
# Builds claude.zip: the plugin as one file, to put in TitanGCS's plugins folder (Documents/TitanGCS/plugins).
# plugin.json is at the top of the zip. The zip's name is the plugin's id, so it stays claude.zip.
set -eu
cd "$(dirname "$0")/.."
sh scripts/vendor.sh
rm -f claude.zip
(cd claude && zip -qr -X ../claude.zip . -x '.*' -x '*/.*')
unzip -l claude.zip
