#!/bin/bash
# usage: imgsize.sh repo tag  (ghcr)
repo=$1; tag=$2
T=$(curl -s "https://ghcr.io/token?scope=repository:$repo:pull" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
A='Accept: application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json,application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json'
idx=$(curl -s -H "Authorization: Bearer $T" -H "$A" https://ghcr.io/v2/$repo/manifests/$tag)
d=$(echo "$idx" | python3 -c 'import json,sys;j=json.load(sys.stdin);print(next((m["digest"] for m in j.get("manifests",[]) if m.get("platform",{}).get("architecture")=="amd64"),""))')
m=$(curl -s -H "Authorization: Bearer $T" -H "$A" https://ghcr.io/v2/$repo/manifests/${d:-$tag})
echo "$m" | python3 -c 'import json,sys;j=json.load(sys.stdin);print("'$repo:$tag'", round(sum(l["size"] for l in j["layers"])/1e6),"MB compressed,",len(j["layers"]),"layers")'
