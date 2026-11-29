#!/bin/sh
# Runs in the clone image (alpine/git) as a helper with emptyDirs at /etc/agenthub/ca and
# /etc/agenthub/ca-bundle, standing in for the agent pod's ConfigMap mount and bundle volume.
# S = the scripts server. Runs the factory's agent init script, the helper variant (PEM in env),
# the failure case, and the git-clone fetch with and without GIT_SSL_CAINFO.
set -u
S=${S:-http://scripts:8000}; T=${T:-https://tlssrv:8443}
for f in ca.crt agent-init.sh helper-init.sh clone-env.sh; do wget -q -O /tmp/$f "$S/$f"; done
sha256sum /tmp/agent-init.sh /tmp/helper-init.sh
cp /tmp/ca.crt /etc/agenthub/ca/ca.crt
echo "== agent init script (ConfigMap mount)"
TERMINATION_MESSAGE_PATH=/tmp/term sh /tmp/agent-init.sh; echo "exit=$?"
ls -l /etc/agenthub/ca-bundle
echo "public roots kept: $(grep -c 'BEGIN CERTIFICATE' /etc/agenthub/ca-bundle/ca-certificates.crt) certificates in the merged bundle, $(grep -c 'BEGIN CERTIFICATE' /etc/ssl/certs/ca-certificates.crt) in the image bundle"
tail -c 300 /etc/agenthub/ca-bundle/ca-certificates.crt | grep -q 'END CERTIFICATE' && echo "organisation CA is the last entry"
wget -q --post-file=/etc/agenthub/ca-bundle/ca-certificates.crt -O /dev/null "$S/agent-bundle.crt" && echo "bundle uploaded"
echo "== git-clone fetch without GIT_SSL_CAINFO"
git clone -q "$T/repo.git" /tmp/c1 2>&1 | tail -1
echo "== git-clone fetch with the factory's clone env"
( . /tmp/clone-env.sh; env | grep GIT_SSL_CAINFO; git clone -q "$T/repo.git" /tmp/c2 && cat /tmp/c2/README )
echo "== helper init script (PEM in env)"
rm -f /etc/agenthub/ca-bundle/*
AGENTHUB_TRUSTED_CA_PEM="$(cat /tmp/ca.crt)" TERMINATION_MESSAGE_PATH=/tmp/term sh /tmp/helper-init.sh; echo "exit=$?"
wget -q --post-file=/etc/agenthub/ca-bundle/ca-certificates.crt -O /dev/null "$S/helper-bundle.crt"
wget -q --post-file=/etc/agenthub/ca-bundle/ca.crt -O /dev/null "$S/helper-ca.crt" && echo "helper bundle uploaded"
echo "== a ca.crt without a certificate ends the start"
rm -f /etc/agenthub/ca-bundle/*
echo "not a certificate" > /etc/agenthub/ca/ca.crt
TERMINATION_MESSAGE_PATH=/tmp/term sh /tmp/agent-init.sh; echo "exit=$?"; echo "termination message: $(cat /tmp/term)"
echo done
sleep 86400
