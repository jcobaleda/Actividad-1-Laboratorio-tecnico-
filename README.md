# Actividad 1: Laboratorio técnico

[![CI](https://github.com/jcobaleda/Actividad-1-Laboratorio-tecnico-/actions/workflows/ci.yml/badge.svg)](https://github.com/jcobaleda/Actividad-1-Laboratorio-tecnico-/actions/workflows/ci.yml)

Aplicación web de gestión de tareas (Node.js + Express) usada como base del proyecto del módulo DevOps.

- **CI con GitHub Actions** → lint, pruebas, npm audit, **SonarQube** (SAST) y **Snyk** (SCA) en cada `push` / `pull request`.
- **CD con Jenkins** → pruebas, SonarQube, Snyk, Trivy, publicación en Docker Hub y despliegue en **Kubernetes**.
- **Monitoreo** → la app expone `/metrics`; **Prometheus** las recolecta y **Grafana** las muestra en un dashboard con alertas (CPU, memoria, estado de pods, tráfico, errores, latencia).

| Documento | Contenido |
|---|---|
| [`docs/ENTREGABLE_2.md`](docs/ENTREGABLE_2.md) | **Entregable 2**: flujo CI/CD, herramientas y justificación, monitoreo, evidencias y reflexión |
| [`docs/INFORME_SEGURIDAD.md`](docs/INFORME_SEGURIDAD.md) | Resultados de SonarQube / npm audit / Snyk / Trivy y recomendaciones |
| [`docs/DOCUMENTACION_TECNICA.md`](docs/DOCUMENTACION_TECNICA.md) | Entregable 1: diseño de los pipelines y arquitectura base |

---

## Flujo CI/CD

```mermaid
flowchart LR
    Dev[Desarrollador] -->|git push / PR| GH[(GitHub)]
    GH -->|evento| GHA[GitHub Actions<br/>CI]
    GHA --> C1[ESLint + Jest + npm audit] --> C2[SonarQube] & C3[Snyk] & C4[docker build + smoke test]
    C2 & C3 & C4 -->|✔ main verde| J[Jenkins<br/>CD]
    J --> D1[Tests] --> D2[SonarQube ∥ Snyk] --> D3[docker build] --> D4[Trivy ∥ Snyk Container] --> D5[docker push]
    D5 --> REG[(Docker Hub)]
    REG -->|DEPLOY=true| K8S[Kubernetes<br/>Deployment + Service]
    K8S -->|/metrics| PROM[Prometheus] --> GRAF[Grafana<br/>dashboard + alertas]
```

| Pipeline | Herramienta | Disparador | Stages |
|---|---|---|---|
| CI | GitHub Actions (`.github/workflows/ci.yml`) | `push` a cualquier rama, `pull_request` a `main`, manual | Build & Test → SAST SonarQube ∥ SCA Snyk ∥ Validar imagen Docker |
| CD | Jenkins (`Jenkinsfile`) | Manual / webhook / tras CI verde en `main` | Clonar → Verificar → SonarQube ∥ Snyk → Construir imagen → Trivy ∥ Snyk Container → Publicar → Desplegar → Registrar monitoreo |

---

## Estructura del repositorio

```
.
├── .github/workflows/ci.yml   # Pipeline CI (GitHub Actions + SonarQube + Snyk)
├── Jenkinsfile                # Pipeline CD (Jenkins)
├── sonar-project.properties   # Configuración del análisis SonarQube
├── Dockerfile                 # Imagen multi-stage, usuario no root
├── jenkins/                   # Jenkins + Docker-in-Docker + SonarQube en docker compose
├── k8s/
│   ├── namespace.yaml, deployment.yaml, service.yaml
│   ├── kind-cluster.yaml      # Clúster local
│   └── monitoring/            # ServiceMonitor, PrometheusRule, dashboard y alertas de Grafana (kustomize)
├── monitoring/
│   └── kube-prometheus-stack-values.yaml   # Helm: Prometheus + Grafana + Alertmanager
├── scripts/
│   ├── deploy-local.sh        # kind + monitoreo + app en un comando
│   └── generate-traffic.sh    # Tráfico de ejemplo para el dashboard
├── src/                       # Backend (Express) + métricas (prom-client)
├── public/                    # Frontend estático
├── tests/                     # Pruebas con Jest + Supertest
└── docs/                      # Documento técnico, informe de seguridad y evidencias
```

---

## Ejecución local

```bash
npm install
npm run lint          # análisis estático
npm test              # pruebas
npm run test:coverage # pruebas + reporte de cobertura
npm start             # http://localhost:3000
```

Con Docker:

```bash
docker build -t devops-tasks-app .
docker run -p 3000:3000 devops-tasks-app
curl http://localhost:3000/health
```

### API

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/health` | Estado del servicio (usado por las probes de Kubernetes) |
| GET | `/metrics` | Métricas en formato Prometheus |
| GET | `/api/tasks` | Lista las tareas |
| GET | `/api/tasks/:id` | Obtiene una tarea |
| POST | `/api/tasks` | Crea una tarea `{ "title": "..." }` |
| PATCH | `/api/tasks/:id` | Actualiza estado `{ "done": true }` |
| DELETE | `/api/tasks/:id` | Elimina una tarea |

---

## Configuración del pipeline CD en Jenkins

1. Instalar plugins: ver [`jenkins/plugins.txt`](jenkins/plugins.txt) (la imagen de `jenkins/` ya los trae).
2. Crear credenciales en *Manage Jenkins → Credentials*:
   - `dockerhub-credentials` – *Username with password* (usar un **Access Token** de Docker Hub, no la contraseña).
   - `sonar-token` – *Secret text* (SonarQube → My Account → Security → Generate token).
   - `snyk-token` – *Secret text* (app.snyk.io → Account settings → Auth token).
   - `kubeconfig` – *Secret file* (solo si se usará `DEPLOY=true`; con kind: `kind get kubeconfig --name devops-lab --internal`).
3. Crear un job tipo **Pipeline** → *Pipeline script from SCM* → Git → URL del repo → Script Path: `Jenkinsfile`.
4. Ajustar `REPO_URL` en el `Jenkinsfile` y el parámetro `DOCKERHUB_USER`.
5. *Build with Parameters*.

Jenkins en local, configurado automáticamente (usuario admin, credenciales `sonar-token` y `kubeconfig`, job `actividad-1-cd`):

```bash
SONAR_ADMIN_PASSWORD='<contraseña de admin en SonarQube>' \
DOCKERHUB_USER='<usuario>' DOCKERHUB_TOKEN='<access token>' \
SNYK_TOKEN='<token, opcional>' \
./scripts/prepare-jenkins.sh
```

Levanta Jenkins en `http://localhost:8080` (con Docker CLI, kubectl y los plugins ya instalados) y SonarQube en `http://localhost:9000`, conectados a la red del clúster kind. Los secretos se guardan en `jenkins/secrets/` (ignorado por git) y los carga [`jenkins/init.groovy.d/01-lab-setup.groovy`](jenkins/init.groovy.d/01-lab-setup.groovy) en cada arranque. La contraseña del usuario `admin` queda en `jenkins/secrets/admin-password`. Si no tienes token de Snyk, ejecuta el job con `RUN_SNYK=false`.

Jenkins usa un daemon Docker-in-Docker que comparte el volumen `jenkins_home` (así funcionan los `docker run -v $PWD:/app` del pipeline).

---

---

## Seguridad en GitHub Actions

En *Settings → Secrets and variables → Actions*:

| Tipo | Nombre | Valor |
|---|---|---|
| Secret | `SNYK_TOKEN` | Token de app.snyk.io |
| Secret | `SONAR_TOKEN` | Token de SonarCloud (o de un SonarQube accesible desde internet) |
| Variable | `SONAR_HOST_URL` | `https://sonarcloud.io` |
| Variable | `SONAR_ORGANIZATION` / `SONAR_PROJECT_KEY` | Organización y clave del proyecto en SonarCloud |

Si falta un secreto, el job correspondiente se omite con un aviso.

---

## Kubernetes + Prometheus + Grafana en local

```bash
GRAFANA_ADMIN_PASSWORD='<elegir>' ./scripts/deploy-local.sh
./scripts/generate-traffic.sh
```

| Servicio | URL |
|---|---|
| App | http://localhost:30080 |
| Grafana (dashboard *DevOps Lab → Actividad 1 – Kubernetes*) | http://localhost:30300 |
| Prometheus | http://localhost:30090 |

---

## Evidencias de ejecución (entregable 1)

| Evidencia | Captura |
|---|---|
| GitHub Actions – ejecución exitosa | ![](docs/img/github-actions.png) |
| Jenkins – Stage View | ![](docs/img/jenkins-stages.png) |
| Docker Hub – imagen publicada | ![](docs/img/dockerhub.png) |

Detalle completo de las 6 evidencias en [docs/DOCUMENTACION_TECNICA.md](docs/DOCUMENTACION_TECNICA.md#7-evidencias). Las del entregable 2 están en [docs/ENTREGABLE_2.md](docs/ENTREGABLE_2.md#6-evidencias).
