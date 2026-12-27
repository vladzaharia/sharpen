#!/bin/zsh
# Makes the files small: WebP pictures, meshopt geometry. Usage: pack.sh <in folder> <out folder> <picture size> <name>...
set -e
in=$1 out=$2 size=$3; shift 3
mkdir -p $out
for name in $@; do
  t=$(mktemp -d)
  npx --yes @gltf-transform/cli@4 resize $in/$name.glb $t/a.glb --width $size --height $size >/dev/null
  npx --yes @gltf-transform/cli@4 webp $t/a.glb $t/b.glb --quality 86 >/dev/null
  npx --yes @gltf-transform/cli@4 meshopt $t/b.glb $out/$name.glb --level medium --quantize-position 14 --quantize-normal 10 --quantize-texcoord 14 --quantize-color 8 >/dev/null
  rm -r $t
  print "$name $(( $(stat -f %z $in/$name.glb) / 1000 )) KB, packed $(( $(stat -f %z $out/$name.glb) / 1000 )) KB"
done
