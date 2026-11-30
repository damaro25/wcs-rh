#!/bin/sh
# Creates a self-signed certificate for a test server. Production uses the certificate
# provided by WCS IT ([À CONFIRMER]: internal CA or public certificate).
set -eu
NAME="${1:-localhost}"
DIR="$(dirname "$0")/../nginx/certs"
mkdir -p "$DIR"
openssl req -x509 -nodes -newkey rsa:2048 -days 365 \
  -subj "/CN=${NAME}" -addext "subjectAltName=DNS:${NAME},DNS:localhost,IP:127.0.0.1" \
  -keyout "$DIR/privkey.pem" -out "$DIR/fullchain.pem"
chmod 600 "$DIR/privkey.pem"
echo "Certificate written to $DIR for ${NAME}"
