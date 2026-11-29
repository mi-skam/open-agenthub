#!/bin/sh
# Creates a throwaway private CA and a server certificate signed by it for the names given.
# Usage: make-ca.sh <out-dir> <dns-name>...
set -eu
out=$1; shift
mkdir -p "$out"
san=$(for n in "$@"; do printf 'DNS:%s,' "$n"; done); san=${san%,}
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Trusted CA proof root" \
  -keyout "$out/ca.key" -out "$out/ca.crt" \
  -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=$1" -keyout "$out/server.key" -out "$out/server.csr" 2>/dev/null
printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' "$san" > "$out/ext.cnf"
openssl x509 -req -in "$out/server.csr" -CA "$out/ca.crt" -CAkey "$out/ca.key" -CAcreateserial \
  -days 2 -extfile "$out/ext.cnf" -out "$out/server.crt" 2>/dev/null
echo "CA and server certificate for: $*"
