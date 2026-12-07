#!/usr/bin/env bash
# Levanta el entorno completo en local: clúster kind + app + Prometheus + Grafana.
# Equivale a lo que hace el stage 7-8 del Jenkinsfile, pero con una imagen construida
# localmente (sin pasar por Docker Hub).
#
# Requisitos: docker, kind, kubectl, helm
# Uso:        GRAFANA_ADMIN_PASSWORD='<contraseña>' ./scripts/deploy-local.sh
set -euo pipefail
cd "$(dirname "$0")/.."

CLUSTER=devops-lab
NAMESPACE=devops-lab
IMAGE=devops-tasks-app:local
: "${GRAFANA_ADMIN_PASSWORD:?Defina GRAFANA_ADMIN_PASSWORD}"

echo "==> 1/5 Clúster kind"
kind get clusters | grep -qx "$CLUSTER" || kind create cluster --config k8s/kind-cluster.yaml
kubectl config use-context "kind-$CLUSTER" >/dev/null

echo "==> 2/5 Prometheus + Grafana (kube-prometheus-stack)"
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts >/dev/null 2>&1 || true
helm repo update prometheus-community >/dev/null
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack \
  -n monitoring --create-namespace \
  -f monitoring/kube-prometheus-stack-values.yaml \
  --set grafana.adminPassword="$GRAFANA_ADMIN_PASSWORD" \
  --wait --timeout 10m

echo "==> 3/5 Imagen de la aplicación"
docker build -t "$IMAGE" --build-arg APP_VERSION="local-$(git rev-parse --short HEAD)" .
kind load docker-image "$IMAGE" --name "$CLUSTER"

echo "==> 4/5 Despliegue de la aplicación"
kubectl apply -f k8s/namespace.yaml
sed "s|IMAGE_PLACEHOLDER|$IMAGE|g" k8s/deployment.yaml | kubectl apply -n "$NAMESPACE" -f -
kubectl apply -n "$NAMESPACE" -f k8s/service.yaml
kubectl rollout status deployment/devops-tasks-app -n "$NAMESPACE" --timeout=180s

echo "==> 5/5 ServiceMonitor, alertas y dashboard"
kubectl apply -k k8s/monitoring

cat <<MSG

Listo:
  App         http://localhost:30080
  Grafana     http://localhost:30300   (admin / \$GRAFANA_ADMIN_PASSWORD)
  Prometheus  http://localhost:30090
Genere tráfico con:  ./scripts/generate-traffic.sh
MSG
