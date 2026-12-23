#!/bin/sh
# Certificat : celui monté dans /etc/lims/tls (server.crt / server.key), sinon une autorité locale et un
# certificat auto-générés et conservés dans le volume (le certificat de l'autorité est servi sur /lims-ca.crt).
# Quand le nom ou les adresses du serveur changent, le certificat est réémis au démarrage par la même autorité :
# rien à réinstaller sur les postes. Un certificat fourni par l'établissement n'est jamais remplacé.
set -eu
TLS="${LIMS_TLS_DIR:-/etc/lims/tls}"
WEB="${LIMS_WEB_DIR:-/usr/share/lims/web}"
HOST="${LIMS_HOSTNAME:-lims}"
mkdir -p "${TLS}"

write_config() {
    printf '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=%s\n[ext]\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:%s,DNS:localhost,IP:127.0.0.1%s%s\n' \
        "${HOST}" "${HOST}" "${LIMS_SERVER_SAN:+,${LIMS_SERVER_SAN}}" "${LIMS_EXTRA_SAN:+,${LIMS_EXTRA_SAN}}" > "$1"
}

# Émission dans des fichiers .new : en cas d'échec, le certificat en place reste utilisable.
issue_certificate() {
    openssl req -new -newkey rsa:2048 -nodes -keyout "${TLS}/server.key.new" -out "${TLS}/server.csr" -config "${TLS}/server.cnf.new" >/dev/null 2>&1 \
        && openssl x509 -req -in "${TLS}/server.csr" -CA "${TLS}/ca.crt" -CAkey "${TLS}/ca.key" -CAcreateserial -out "${TLS}/server.crt.new" \
            -days 825 -sha256 -extfile "${TLS}/server.cnf.new" -extensions ext >/dev/null 2>&1 \
        || { rm -f "${TLS}/server.csr" "${TLS}"/server.*.new; return 1; }
    chmod 600 "${TLS}/server.key.new"
    mv "${TLS}/server.key.new" "${TLS}/server.key"
    mv "${TLS}/server.crt.new" "${TLS}/server.crt"
    mv "${TLS}/server.cnf.new" "${TLS}/server.cnf"
    rm -f "${TLS}/server.csr"
}

if [ ! -s "${TLS}/server.crt" ] || [ ! -s "${TLS}/server.key" ]; then
    if [ ! -s "${TLS}/ca.key" ]; then
        openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -sha256 -keyout "${TLS}/ca.key" -out "${TLS}/ca.crt" \
            -subj "/O=LIMS/CN=Autorite locale LIMS (docker)" -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
            -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1
        chmod 600 "${TLS}/ca.key"
    fi
    write_config "${TLS}/server.cnf.new"
    issue_certificate || { echo "Création du certificat HTTPS impossible : vérifiez LIMS_HOSTNAME et LIMS_EXTRA_SAN." >&2; exit 1; }
    echo "Certificat HTTPS généré pour ${HOST}."
elif [ -s "${TLS}/ca.key" ] && openssl verify -CAfile "${TLS}/ca.crt" "${TLS}/server.crt" >/dev/null 2>&1; then
    write_config "${TLS}/server.cnf.new"
    if cmp -s "${TLS}/server.cnf.new" "${TLS}/server.cnf"; then
        rm -f "${TLS}/server.cnf.new"
    elif issue_certificate; then
        echo "Certificat HTTPS réémis (nom ou adresses du serveur modifiés)."
    else
        echo "Certificat HTTPS non réémis : vérifiez LIMS_HOSTNAME et LIMS_EXTRA_SAN. L'ancien reste en service." >&2
    fi
fi
[ -s "${TLS}/ca.crt" ] && cp "${TLS}/ca.crt" "${WEB}/lims-ca.crt"
exec "$@"
