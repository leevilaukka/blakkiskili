#!/bin/sh
# Builds web/static/og-background.jpg, the background of link preview cards (src/server/ogimage.ts):
# the goat in flames on the right (deploy/miniapp/logo-512.webp), its flames blurred and darkened
# on the left where the cards' text goes, in the look of the Discord banner. Needs ImageMagick 7.
set -eu
cd "$(dirname "$0")/.."
logo=deploy/miniapp/logo-512.webp
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Left: the picture's right edge (only flames), mirrored into a strip, stretched and blurred.
magick "$logo" -crop 80x512+432+0 +repage \( +clone -flop \) +append \( +clone -flop \) +append \( +clone \) +append \
  -resize '1200x630!' -blur 0x28 -modulate 55,110 "$tmp/bg.png"
# Right: the picture, its left 240 px fading in.
magick -size 630x630 xc:white \( -size 630x240 gradient:black-white -rotate -90 \) -gravity west -composite "$tmp/mask.png"
magick "$logo" -resize 630x630 "$tmp/mask.png" -alpha off -compose copy_opacity -composite "$tmp/fg.png"
# Shade under the text, gone by x = 860.
magick -size 630x860 gradient:'rgba(36,0,5,0.86)-rgba(36,0,5,0)' -rotate -90 "$tmp/shade.png"
magick "$tmp/bg.png" "$tmp/fg.png" -gravity northwest -geometry +570+0 -compose over -composite \
  "$tmp/shade.png" -geometry +0+0 -compose over -composite -strip -quality 85 web/static/og-background.jpg
