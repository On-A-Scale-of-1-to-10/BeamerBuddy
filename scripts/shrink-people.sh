#!/bin/sh
# Shrinks the full-size figures in assets/models (git-ignored) to the small copies the app bundles, in src/scene/people.
# Run from the repo root: sh scripts/shrink-people.sh   (ERROR=0.01 keeps more detail, at about twice the size)
set -e
OUT="$(pwd)/src/scene/people"
TMP=$(mktemp -d)
for f in assets/models/*__stand_idle.glb assets/models/*__stand_arms_up.glb \
  assets/models/*__sit_chair.glb assets/models/*__sit_floor.glb; do
  npx -y @gltf-transform/cli@4 weld "$f" "$TMP/w.glb" >/dev/null
  npx -y @gltf-transform/cli@4 simplify "$TMP/w.glb" "$TMP/s.glb" --ratio 0.03 --error "${ERROR:-0.02}" >/dev/null
  npx -y @gltf-transform/cli@4 prune "$TMP/s.glb" "$OUT/$(basename "$f")" >/dev/null
done
rm -rf "$TMP"
