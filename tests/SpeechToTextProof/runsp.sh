#!/bin/bash
# runsp.sh MODEL CORES: the image's speaches (same venv, faster-whisper/CTranslate2) pinned to CORES
m=$1; n=$2; S=~/stt/img/speaches/home/ubuntu/speaches; port=$((8100+n))
cd $S
HF_HOME=~/stt/hf PYTHONPATH=$S/src WHISPER__CPU_THREADS=$n DO_NOT_TRACK=1 HF_HUB_DISABLE_TELEMETRY=1 \
 taskset -c 0-$((n-1)) .venv/bin/python -m uvicorn --factory speaches.main:create_app --host 127.0.0.1 --port $port > ~/stt/logs/sp-$m-$n.log 2>&1 &
pid=$!
until curl -s -o /dev/null http://127.0.0.1:$port/health; do sleep 0.5; kill -0 $pid || { tail ~/stt/logs/sp-$m-$n.log; exit 1; }; done
curl -s -X POST http://127.0.0.1:$port/v1/models/Systran/faster-whisper-$m >/dev/null
idle=$(awk '/VmRSS/{print $2}' /proc/$pid/status)
c0=$(awk '{print $14+$15}' /proc/$pid/stat)
cd ~/stt; venv/bin/python bench.py http://127.0.0.1:$port Systran/faster-whisper-$m "speaches $m ${n}c" 2
c1=$(awk '{print $14+$15}' /proc/$pid/stat)
echo "RES speaches $m ${n}c idleRSS=$((idle/1024))MiB peakRSS=$(( $(awk '/VmHWM/{print $2}' /proc/$pid/status)/1024 ))MiB cpu_s=$(( (c1-c0)/100 ))"
kill $pid; wait $pid 2>/dev/null
