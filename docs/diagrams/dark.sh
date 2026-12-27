#!/bin/sh
# Writes the dark twin of every diagram here: edit x.svg, then run this for x-dark.svg.
#   sh docs/diagrams/dark.sh
# Plain SVG, not ```mermaid, because GitHub's mobile app shows mermaid blocks as code.
# Colours are swapped by exact hex; the lower-case #0c0e12 (ink on lime) stays.
set -e
cd "$(dirname "$0")"
for f in *.svg; do
  case $f in *-dark.svg) continue ;; esac
  sed -e 's/#0C0E12/#EEF1F6/g' -e 's/#4B5563/#A7AEBB/g' -e 's/#5F6775/#8B919C/g' \
      -e 's/#7C8493/#5C6472/g' -e 's/#D5D9E0/#2A303A/g' -e 's/#FFFFFF/#1B1F26/g' \
      -e 's/#F4F5F7/#0c0e12/g' -e 's/#E9ECF1/#12151B/g' "$f" > "${f%.svg}-dark.svg"
done
