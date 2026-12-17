#!/bin/bash
# runwcpp.sh MODEL CORES: the image's whisper-server pinned to CORES, then bench + peak RSS + CPU seconds
m=$1; n=$2; extra="${3:-}"; W=~/stt/img/wcpp/app/build/bin; port=$((9000+n))
cd ~/stt; tmp=$(mktemp -d)
PATH=~/stt/bin:$PATH LD_LIBRARY_PATH=$W:$HOME/stt/wlib taskset -c 0-$((n-1)) $W/whisper-server -m models/ggml-$m.bin -t $n --host 127.0.0.1 --port $port \
  --inference-path /v1/audio/transcriptions --convert --tmp-dir $tmp $extra > logs/wcpp-$m-$n.log 2>&1 &
pid=$!
until curl -s -o /dev/null http://127.0.0.1:$port/; do sleep 0.5; kill -0 $pid || { tail logs/wcpp-$m-$n.log; exit 1; }; done
idle=$(awk '/VmRSS/{print $2}' /proc/$pid/status)
c0=$(awk '{print $14+$15}' /proc/$pid/stat)
venv/bin/python bench.py http://127.0.0.1:$port "$m" "whisper.cpp $m ${n}c$extra" 2
c1=$(awk '{print $14+$15}' /proc/$pid/stat)
echo "RES whisper.cpp $m ${n}c$extra idleRSS=$((idle/1024))MiB peakRSS=$(( $(awk '/VmHWM/{print $2}' /proc/$pid/status)/1024 ))MiB cpu_s=$(( (c1-c0)/100 )) tmpfiles_left=$(ls $tmp | wc -l)"
kill $pid; wait $pid 2>/dev/null; rm -rf $tmp
