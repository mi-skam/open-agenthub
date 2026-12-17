#!/bin/bash
# pull.sh repo tag dest: download amd64 layers and unpack them in order (whiteouts ignored)
set -e; repo=$1; tag=$2; dest=$3; mkdir -p $dest $dest.blobs
T=$(curl -s "https://ghcr.io/token?scope=repository:$repo:pull" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
A='Accept: application/vnd.oci.image.index.v1+json,application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json'
d=$(curl -s -H "Authorization: Bearer $T" -H "$A" https://ghcr.io/v2/$repo/manifests/$tag | python3 -c 'import json,sys;j=json.load(sys.stdin);print(next(m["digest"] for m in j["manifests"] if m.get("platform",{}).get("architecture")=="amd64"))')
for l in $(curl -s -H "Authorization: Bearer $T" -H "$A" https://ghcr.io/v2/$repo/manifests/$d | python3 -c 'import json,sys;print(" ".join(l["digest"] for l in json.load(sys.stdin)["layers"]))'); do
  curl -sL -H "Authorization: Bearer $T" -o $dest.blobs/${l#sha256:} https://ghcr.io/v2/$repo/blobs/$l &
done; wait
for l in $(ls -tr $dest.blobs); do :; done
for l in $(curl -s -H "Authorization: Bearer $T" -H "$A" https://ghcr.io/v2/$repo/manifests/$d | python3 -c 'import json,sys;print(" ".join(l["digest"] for l in json.load(sys.stdin)["layers"]))'); do
  tar -xf $dest.blobs/${l#sha256:} -C $dest --no-same-owner --no-same-permissions --exclude='dev/*' 2>/dev/null || true; chmod -R u+rwX $dest 2>/dev/null || true
done
rm -rf $dest.blobs; echo "done $repo:$tag $(du -sh $dest | cut -f1)"
