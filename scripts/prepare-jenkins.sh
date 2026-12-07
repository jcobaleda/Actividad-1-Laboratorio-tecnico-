#!/usr/bin/env bash
# Deja Jenkins listo para ejecutar el pipeline CD sin configuración manual:
#   - contraseña del usuario admin de Jenkins (se genera si no existe)
#   - token de SonarQube (se genera con la API de SonarQube)
#   - kubeconfig del clúster kind con la dirección interna de la red "kind"
#   - (opcional) Docker Hub y Snyk, si se pasan por variables de entorno
# Los secretos se guardan en jenkins/secrets/ (ignorado por git) y los carga
# jenkins/init.groovy.d/01-lab-setup.groovy al arrancar Jenkins.
#
# Requisitos: clúster kind "devops-lab" creado (./scripts/deploy-local.sh)
# Uso:
#   SONAR_ADMIN_PASSWORD='<contraseña de admin en SonarQube>' \
#   DOCKERHUB_USER='<usuario>' DOCKERHUB_TOKEN='<access token>' \
#   SNYK_TOKEN='<token>' \
#   ./scripts/prepare-jenkins.sh
# DOCKERHUB_* y SNYK_TOKEN son opcionales: se pueden añadir después y volver a ejecutar.
set -euo pipefail
cd "$(dirname "$0")/.."

SECRETS=jenkins/secrets
COMPOSE=(docker compose -f jenkins/docker-compose.yml -f jenkins/docker-compose.kind.yml)
SONAR_URL=http://localhost:9000
mkdir -p "$SECRETS" && chmod 700 "$SECRETS"
save() { umask 077; printf '%s' "$2" > "$SECRETS/$1"; }

echo "==> 1/4 Contraseña de admin de Jenkins"
[ -s "$SECRETS/admin-password" ] || save admin-password "$(openssl rand -base64 18 | tr -d '/+=')"

echo "==> 2/4 kubeconfig interno del clúster kind"
kind get kubeconfig --name devops-lab --internal > "$SECRETS/kubeconfig"
chmod 600 "$SECRETS/kubeconfig"

echo "==> 3/4 Docker Hub / Snyk (opcionales)"
if [ -n "${DOCKERHUB_USER:-}" ] && [ -n "${DOCKERHUB_TOKEN:-}" ]; then
  save dockerhub-user "$DOCKERHUB_USER"; save dockerhub-token "$DOCKERHUB_TOKEN"
fi
[ -n "${SNYK_TOKEN:-}" ] && save snyk-token "$SNYK_TOKEN"

echo "==> 4/4 Jenkins + SonarQube"
"${COMPOSE[@]}" up -d --build sonarqube
until curl -fs "$SONAR_URL/api/system/status" | grep -q '"UP"'; do sleep 5; done
if [ ! -s "$SECRETS/sonar-token" ]; then
  : "${SONAR_ADMIN_PASSWORD:?Defina SONAR_ADMIN_PASSWORD (contraseña de admin en SonarQube)}"
  curl -fs -u "admin:$SONAR_ADMIN_PASSWORD" -X POST "$SONAR_URL/api/user_tokens/generate" \
    --data-urlencode "name=jenkins-$(date +%s)" --data-urlencode type=GLOBAL_ANALYSIS_TOKEN \
    | python3 -c 'import sys,json; print(json.load(sys.stdin)["token"], end="")' > "$SECRETS/sonar-token"
  chmod 600 "$SECRETS/sonar-token"
fi
"${COMPOSE[@]}" up -d --build --force-recreate jenkins
until curl -fs -o /dev/null http://localhost:8080/login; do sleep 5; done

echo
echo "Jenkins listo en http://localhost:8080  (usuario: admin, contraseña en $SECRETS/admin-password)"
echo "Job: actividad-1-cd  ->  Build with Parameters"
for c in dockerhub-token snyk-token; do
  [ -s "$SECRETS/$c" ] || echo "  · Falta $c: el stage correspondiente fallará (Snyk se puede omitir con RUN_SNYK=false)"
done
