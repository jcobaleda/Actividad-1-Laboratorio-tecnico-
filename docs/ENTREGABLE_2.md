# Documento técnico – Entregable 2
## Pipeline CI/CD con seguridad y monitoreo

**Proyecto:** Actividad 1
**Fase:** 2 – Implementación: CI/CD + seguridad (SonarQube, Snyk) + monitoreo (Prometheus, Grafana) sobre Kubernetes
**Repositorio:** https://github.com/jcobaleda/Actividad-1-Laboratorio-tecnico-
**Autor:** Jonathan Cobaleda Cabrera · **Fecha:** 06-12-2026

La fase 1 (diseño de los pipelines, elección de tecnologías y arquitectura base) está documentada en [`DOCUMENTACION_TECNICA.md`](DOCUMENTACION_TECNICA.md); sus evidencias se generaron en el repositorio de esa entrega, https://github.com/jcobaleda/activada_3_laboratorio. El detalle de los hallazgos de seguridad está en [`INFORME_SEGURIDAD.md`](INFORME_SEGURIDAD.md).

---

## Índice
1. [Objetivo y alcance](#1-objetivo-y-alcance)
2. [Descripción del flujo CI/CD](#2-descripción-del-flujo-cicd)
3. [Herramientas utilizadas y justificación](#3-herramientas-utilizadas-y-justificación)
4. [Despliegue en Kubernetes](#4-despliegue-en-kubernetes)
5. [Monitoreo: Prometheus y Grafana](#5-monitoreo-prometheus-y-grafana)
6. [Evidencias](#6-evidencias)
7. [Reflexión sobre eficiencia operativa](#7-reflexión-sobre-eficiencia-operativa)
8. [Cómo reproducir el laboratorio](#8-cómo-reproducir-el-laboratorio)

---

## 1. Objetivo y alcance

Ampliar los pipelines de la fase 1 para que cubran el ciclo de vida completo: un cambio en GitHub se valida (calidad, pruebas, seguridad), se empaqueta como imagen, se despliega en Kubernetes y queda observado con métricas, dashboard y alertas, sin pasos manuales entre medio.

| Requisito de la actividad | Implementación | Archivo(s) |
|---|---|---|
| Pipeline CI | GitHub Actions: build, lint, pruebas, npm audit, SonarQube, Snyk, imagen + smoke test | [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) |
| Pipeline CD | Jenkins: pruebas, SonarQube, Snyk, Trivy, push a Docker Hub, despliegue K8s, registro de monitoreo | [`Jenkinsfile`](../Jenkinsfile) |
| SonarQube | Servidor en contenedor + scanner en CI y CD con Quality Gate bloqueante | [`sonar-project.properties`](../sonar-project.properties), [`jenkins/docker-compose.yml`](../jenkins/docker-compose.yml) |
| Snyk | `snyk test`, `snyk code`, `snyk container`, `snyk monitor` | `ci.yml` (job `snyk`), `Jenkinsfile` (3b, 5b) |
| Archivos de despliegue K8s | Namespace, Deployment endurecido, Service, clúster kind | [`k8s/`](../k8s) |
| Prometheus | kube-prometheus-stack (Helm) + `ServiceMonitor` + `PrometheusRule` | [`monitoring/`](../monitoring), [`k8s/monitoring/`](../k8s/monitoring) |
| Grafana | Dashboard y alertas como código (ConfigMaps cargados por el sidecar) | [`k8s/monitoring/grafana/`](../k8s/monitoring/grafana) |
| Métricas de la app | Endpoint `/metrics` con prom-client | [`src/metrics.js`](../src/metrics.js) |

---

## 2. Descripción del flujo CI/CD

```mermaid
flowchart TB
    dev[Desarrollador] -->|git push / PR| gh[(GitHub)]

    subgraph CI["CI · GitHub Actions (ci.yml)"]
      direction LR
      bt["Build & Test<br/>Node 22 y 24<br/>ESLint · Jest ≥80 % · npm audit"]
      sq["SAST · SonarQube<br/>Quality Gate"]
      sn["SCA · Snyk<br/>HIGH/CRITICAL bloquea<br/>SARIF → Security"]
      db["Docker build<br/>smoke /health + /metrics"]
      bt --> sq & sn & db
    end

    subgraph CD["CD · Jenkins (Jenkinsfile)"]
      direction LR
      c1[1 Clonar] --> c2[2 Lint + tests<br/>+ cobertura]
      c2 --> c3a[3a SonarQube] & c3b[3b Snyk deps]
      c3a & c3b --> c4[4 docker build]
      c4 --> c5a[5a Trivy] & c5b[5b Snyk container]
      c5a & c5b --> c6[6 docker push]
      c6 --> c7[7 kubectl apply<br/>rollout status]
      c7 --> c8[8 ServiceMonitor<br/>alertas · dashboard]
    end

    gh --> CI
    CI -->|main en verde| CD
    c6 --> hub[(Docker Hub)]
    hub --> k8s

    subgraph k8s["Kubernetes"]
      app["devops-tasks-app<br/>2 réplicas · /metrics"]
      prom[Prometheus] -->|scrape 15 s| app
      ksm[kube-state-metrics<br/>cAdvisor] --> prom
      prom --> graf[Grafana<br/>dashboard + alertas]
      prom --> am[Alertmanager]
    end
```

### 2.1 CI – GitHub Actions

Se dispara en cada `push`, en cada *pull request* a `main` y manualmente. Los jobs se encadenan con `needs` para no gastar análisis de seguridad en código que ni siquiera compila:

| Job | Qué hace | Falla si… |
|---|---|---|
| **Build & Test** (matriz Node 22 / 24) | `npm ci` → ESLint → Jest con cobertura → `npm audit --omit=dev` → publica `coverage/` como artefacto | Error de lint, prueba fallida, cobertura < 80 %, vulnerabilidad HIGH en producción |
| **SAST – SonarQube** | Descarga la cobertura, ejecuta `sonarqube-scan-action` y espera el Quality Gate | Quality Gate en rojo |
| **SCA – Snyk** | `snyk test` (gate), `snyk test --dev` y `snyk code test` (informativos), sube SARIF a *Code scanning*, `snyk monitor` en `main` | Vulnerabilidad HIGH/CRITICAL en dependencias |
| **Validar imagen Docker** | `docker build` + arranca el contenedor y comprueba `/health` y `/metrics` | La imagen no arranca o no expone métricas |

Los jobs de Sonar y Snyk leen sus tokens de *Secrets*; si un secreto no existe, el job emite un *warning* y continúa, de modo que el pipeline funciona en *forks* y en la primera configuración del repositorio.

### 2.2 CD – Jenkins

Pipeline declarativo versionado en el repositorio. Cada stage corresponde a una pregunta:

| Stage | Pregunta | Detalle |
|---|---|---|
| 1. Clonar | ¿Qué versión exacta entrego? | Tag de imagen `<build>-<sha corto>` → trazable e inmutable |
| 2. Lint + tests | ¿Sigue siendo correcta? | Contenedor `node:22-alpine` efímero con el uid de Jenkins; genera `coverage/lcov.info` |
| 3a. SonarQube | ¿El código propio es seguro y mantenible? | `sonar-scanner-cli` contra `http://sonarqube:9000`, `sonar.qualitygate.wait=true` |
| 3b. Snyk | ¿Las dependencias son seguras? | Reporte completo + gate HIGH/CRITICAL (corre en paralelo con 3a) |
| 4. Build | Empaquetar | Imagen multi-stage, usuario no root |
| 5a. Trivy | ¿La imagen (SO + librerías) es segura? | Reporte JSON + gate CRITICAL con parche |
| 5b. Snyk Container | Segunda opinión sobre la imagen | Recomienda imágenes base alternativas |
| 6. Push | Publicar | Docker Hub con *access token* |
| 7. Deploy | Desplegar | `kubectl apply` + `rollout status` (falla si los pods no quedan *Ready*) |
| 8. Monitoreo | ¿Queda observado? | `kubectl apply -k k8s/monitoring` si el Prometheus Operator está instalado |

Parámetros: `SECURITY_GATES` (modo bloqueante o informativo), `DEPLOY`, `K8S_NAMESPACE`, `SONAR_HOST_URL`. Todos los reportes (`snyk-*.json`, `trivy-image.json`, `report-task.txt` de Sonar) se archivan en el build.

### 2.3 Por qué GitHub Actions para CI y Jenkins para CD

- **CI cerca del desarrollador:** el resultado aparece en el propio PR en minutos, sin servidores que mantener.
- **CD en infraestructura propia:** Jenkins guarda las credenciales sensibles (Docker Hub, kubeconfig, tokens) y llega a redes internas (el clúster, SonarQube) que un runner en la nube no ve.
- **Defensa en profundidad:** los análisis de seguridad se ejecutan en ambos lados. Si alguien fuerza un *merge* o lanza Jenkins sobre una rama sin pasar por el PR, el CD vuelve a aplicar los mismos gates antes de publicar nada.

---

## 3. Herramientas utilizadas y justificación

| Herramienta | Función | Por qué se eligió | Alternativas |
|---|---|---|---|
| **GitHub Actions** | CI | Integrado con el repositorio y los PR, gratis en repos públicos, SARIF nativo en la pestaña *Security* | GitLab CI, CircleCI |
| **Jenkins** (+ Docker-in-Docker) | CD | Autoalojado, control total de credenciales y red; *Pipeline as Code*; ecosistema de plugins | ArgoCD, Spinnaker |
| **SonarQube** | SAST y calidad | Analiza bugs, vulnerabilidades, *hotspots*, deuda técnica y cobertura con un **Quality Gate** que bloquea el pipeline; incluye reglas de accesibilidad y de infraestructura como código | Semgrep, CodeQL |
| **Snyk** | SCA, SAST y contenedores | Base de vulnerabilidades curada con rutas de actualización concretas; `snyk monitor` avisa de CVEs nuevos aunque no haya commits | Dependabot, OWASP Dependency-Check |
| **npm audit / Trivy** | SCA rápido / escaneo de imagen | Sin cuenta ni token: siempre hay una red de seguridad aunque falten credenciales de Snyk | Grype |
| **Docker / Docker Hub** | Empaquetado y registro | Imagen inmutable que corre igual en CI, CD y Kubernetes | Podman, GHCR |
| **Kubernetes** (kind en local) | Ejecución | *Rolling updates*, *self-healing* por probes, límites de recursos; manifiestos portables a EKS/AKS/GKE | Docker Swarm, Nomad |
| **Helm – kube-prometheus-stack** | Instalar el stack de monitoreo | Un solo comando instala Prometheus Operator, Prometheus, Alertmanager, Grafana, kube-state-metrics y node-exporter, ya integrados | Manifiestos a mano |
| **Prometheus** (+ prom-client) | Métricas | Modelo *pull*, PromQL, estándar CNCF; el Operator permite declarar *scrape* y alertas como recursos K8s versionados | Datadog, InfluxDB |
| **Grafana** | Visualización y alertas | Dashboards y reglas de alerta como código (provisioning), unifica alertas de Prometheus y propias | Kibana, Prometheus UI |

---

## 4. Despliegue en Kubernetes

| Archivo | Contenido |
|---|---|
| [`k8s/namespace.yaml`](../k8s/namespace.yaml) | Namespace `devops-lab` |
| [`k8s/deployment.yaml`](../k8s/deployment.yaml) | 2 réplicas, *rolling update* sin indisponibilidad (`maxUnavailable: 0`), probes de *readiness*/*liveness* sobre `/health`, `requests`/`limits`, contexto de seguridad endurecido (no root, solo lectura, sin capabilities, seccomp) |
| [`k8s/service.yaml`](../k8s/service.yaml) | NodePort 30080, puerto con nombre `http` que usa el ServiceMonitor |
| [`k8s/kind-cluster.yaml`](../k8s/kind-cluster.yaml) | Clúster local con los NodePort de la app, Grafana y Prometheus publicados en `localhost` |
| [`scripts/deploy-local.sh`](../scripts/deploy-local.sh) | Crea el clúster, instala el monitoreo, construye la imagen, despliega y registra el monitoreo |

El `IMAGE_PLACEHOLDER` del Deployment lo sustituye Jenkins por el tag inmutable de cada build. Así el mismo manifiesto sirve para cualquier versión y un *rollback* consiste en volver a desplegar un tag anterior.

---

## 5. Monitoreo: Prometheus y Grafana

### 5.1 Métricas recolectadas

| Origen | Métricas | Para qué |
|---|---|---|
| **App** (`/metrics`, prom-client) | `http_requests_total{method,route,status}`, `http_request_duration_seconds` (histograma), `tasks_total{done}`, métricas del runtime Node.js (heap, event loop, GC, CPU del proceso) | Tráfico, errores, latencia (señales doradas) y salud del runtime |
| **cAdvisor** (kubelet) | `container_cpu_usage_seconds_total`, `container_memory_working_set_bytes` | Uso real de CPU y memoria por pod |
| **kube-state-metrics** | `kube_pod_status_ready`, `kube_pod_status_phase`, `kube_pod_container_status_restarts_total`, `kube_pod_container_resource_limits` | Estado de los pods, reinicios y límites configurados |

La etiqueta `route` usa la ruta plantilla (`/api/tasks/:id`) en vez de la URL real, para no crear una serie temporal por cada id (cardinalidad controlada).

### 5.2 Dashboard “Actividad 1 – Kubernetes”

Definido en [`devops-tasks-app-dashboard.json`](../k8s/monitoring/grafana/devops-tasks-app-dashboard.json) y cargado automáticamente en la carpeta *DevOps Lab*:

| Fila | Paneles |
|---|---|
| Estado general | Pods listos · Reinicios (1 h) · Peticiones/s · Tasa de error 5xx · Latencia p95 · Tareas almacenadas |
| Recursos de los pods | CPU por pod frente a request/límite · Memoria por pod frente al límite · Fase de los pods · Tabla de pods (nodo, ready, reinicios) |
| Tráfico HTTP | Peticiones por ruta · Latencia p50/p95/p99 · Respuestas por código HTTP |
| Runtime Node.js | Heap usado · Retardo del event loop p99 |

### 5.3 Alertas

**Prometheus / Alertmanager** ([`prometheusrule.yaml`](../k8s/monitoring/prometheusrule.yaml)), visibles también en Grafana → *Alerting*:

| Alerta | Condición | Severidad |
|---|---|---|
| `TasksAppDown` | Ningún pod responde al *scrape* durante 1 min | critical |
| `TasksAppPodNotReady` | Menos de 2 pods *Ready* durante 2 min | warning |
| `TasksAppPodRestarting` | Más de 2 reinicios en 10 min | warning |
| `TasksAppHighErrorRate` | Más del 5 % de respuestas 5xx durante 5 min | warning |
| `TasksAppHighLatency` | p95 > 500 ms durante 5 min | warning |
| `TasksAppHighMemory` | Memoria > 90 % del límite durante 5 min | warning |

**Grafana (alertas gestionadas)** ([`devops-tasks-app-alerts.yaml`](../k8s/monitoring/grafana/devops-tasks-app-alerts.yaml)): pods listos < 2, memoria > 90 % del límite y tasa de error > 5 %, enlazadas a su panel del dashboard.

---

## 6. Evidencias

Evidencias tomadas el 06-12-2026 sobre el entorno local: clúster kind con la app y kube-prometheus-stack, y SonarQube Community en el docker-compose de Jenkins.

### 6.1 Seguridad

**SonarQube:** el Quality Gate pasa; tras corregir los 4 bugs del primer análisis, todas las calificaciones quedan en A con un 96,3 % de cobertura.

![SonarQube – resumen del proyecto](img/sonarqube.png)

La gráfica de actividad muestra la evolución entre el análisis 1.0.0 (4 bugs) y el 1.1.0 (0 bugs):

![SonarQube – actividad](img/sonarqube-activity.png)

**Trivy sobre la imagen:**

```
Escaneo 1 (node:22-alpine original):  1 CRITICAL · 32 HIGH · 15 MEDIUM · 1 LOW  (todo en el npm de la imagen base)
Escaneo 2 (npm eliminado de la imagen): 0 vulnerabilidades · gate CRITICAL superado
npm audit --omit=dev:                   found 0 vulnerabilities
```

El detalle, con los CVE y las correcciones, está en el [informe de seguridad](INFORME_SEGURIDAD.md).

### 6.2 Monitoreo

**Dashboard de Grafana** con tráfico generado por `scripts/generate-traffic.sh`: 2 pods listos, 0 reinicios, ~21 req/s, 0 % de errores 5xx y una latencia p95 de 4,75 ms. CPU y memoria se muestran por pod frente a sus límites (línea discontinua). Hacia las 22:41 se ve el *rolling update* de la imagen corregida: los pods `7dff7cbd94-*` se reemplazan por `6bb95c577d-*` sin caída de tráfico.

![Dashboard de Grafana](img/grafana-dashboard.png)

**Prometheus** descubre los 2 pods de la app a través del ServiceMonitor (2/2 UP):

![Prometheus – targets](img/prometheus-targets.png)

**Alertas:** las 3 reglas propias de Grafana (*Provisioned*) y las 6 de Prometheus (`TasksApp*`) están en estado *Normal*:

![Grafana – reglas de alerta](img/grafana-alerts.png)

![Prometheus – alertas](img/prometheus-alerts.png)

### 6.3 Pipelines en ejecución

El pipeline de Jenkins se ejecutó contra este repositorio. Resultado de los stages de verificación y seguridad:

| Stage | Resultado |
|---|---|
| 1. Clonar repositorio | ✅ |
| 2. Verificar (lint + tests) | ✅ 10 pruebas superadas, cobertura 96,3 % |
| 3a. SAST – SonarQube | ✅ Quality Gate PASSED |
| 4. Construir imagen Docker | ✅ |
| 5a. Escanear imagen – Trivy | ✅ 0 vulnerabilidades, gate superado |

Las evidencias de ejecución de la fase 1 (GitHub Actions, Jenkins y Docker Hub) están en [`DOCUMENTACION_TECNICA.md`](DOCUMENTACION_TECNICA.md#7-evidencias).

---

## 7. Reflexión sobre eficiencia operativa

**La seguridad se movió a la izquierda.** En la fase 1 la seguridad se reducía a `npm audit` y un Trivy no bloqueante. Ahora cada cambio pasa por análisis de código, de dependencias y de imagen antes de existir como artefacto publicado. El primer análisis de SonarQube lo demostró: encontró 4 defectos reales en el frontend (promesas sin manejar que podían borrar lo que el usuario había escrito, y un campo inaccesible) que ni ESLint ni las pruebas detectaban, porque las pruebas cubren solo el backend. Corregirlos costó minutos; descubrirlos en producción, a través de quejas de usuarios, habría costado mucho más.

**Gates proporcionales al riesgo, no "todo bloquea".** Un pipeline que falla por cualquier aviso termina ignorado o desactivado. Por eso los umbrales son deliberados: se bloquea por HIGH/CRITICAL en lo que llega a producción y se informa del resto. El caso de `minimatch` lo ilustra: 18 vulnerabilidades *moderate* que solo existen en las herramientas de prueba y que no llegan a la imagen. Bloquear por ellas habría detenido las entregas sin reducir el riesgo real. Quedan registradas para corregirlas cuando haya una versión compatible de Jest. El parámetro `SECURITY_GATES` permite además introducir una herramienta nueva en modo observación antes de hacerla obligatoria.

**Todo es código y se reutiliza.** Pipelines, configuración de Sonar, manifiestos, reglas de alerta y dashboard están versionados y se revisan en un PR como cualquier otro cambio. El mismo `sonar-project.properties` lo usan CI y CD; el mismo dashboard lo carga cualquier Grafana con el sidecar; el despliegue completo se reproduce con un solo script. Esto reduce el conocimiento tribal y el tiempo de puesta en marcha de un entorno nuevo: de horas de clics a un comando.

**Observabilidad que cierra el ciclo.** Antes, “desplegado” significaba “`kubectl rollout status` terminó”. Ahora el pipeline registra el monitoreo de la versión que despliega, y el equipo ve en un solo dashboard si esa versión aumentó la latencia, los errores o el consumo de memoria. Esto impacta directamente las métricas DORA:
- **Tiempo de recuperación (MTTR):** las alertas de pods no listos, reinicios y tasa de error avisan antes que los usuarios, y el tag inmutable permite volver a la versión anterior en segundos.
- **Tasa de fallos en cambios:** los gates de calidad y seguridad filtran defectos antes del despliegue.
- **Frecuencia de despliegue y *lead time*:** como la validación es automática y paralela (Sonar ∥ Snyk, Trivy ∥ Snyk Container), desplegar más seguido no exige más trabajo manual.

**El escáner de imagen encontró lo que los demás no veían.** SonarQube y npm audit dieron la app por limpia, pero Trivy halló 49 vulnerabilidades, una de ellas CRITICAL, en el npm que trae la imagen base. Ninguna estaba en el código ni en las dependencias del proyecto. La solución fue de tres líneas en el Dockerfile y dejó el escaneo en 0. Es el argumento para combinar varias herramientas en capas distintas (código, dependencias, imagen): cada una cubre un punto ciego de las otras.

**Costes y límites.** Los análisis añaden tiempo al pipeline (SonarQube ~30 s, Snyk ~20 s, Trivy ~30 s en local), mitigado con paralelismo. El entorno local completo (Jenkins, SonarQube, kind y el stack de monitoreo) pide bastante memoria y disco; durante este laboratorio el disco del equipo se llenó y Docker dejó de funcionar, lo que confirma que el monitoreo debe incluir también la infraestructura de las propias herramientas de CI/CD y no solo la aplicación. Para un equipo real, SonarCloud y Grafana Cloud reducirían esa carga operativa a cambio de depender de un proveedor.

---

## 8. Cómo reproducir el laboratorio

Requisitos: Docker (≥ 8 GB de RAM y ~20 GB libres en disco), `kind`, `kubectl`, `helm`, Node.js 22.

```bash
# 1. Clúster + monitoreo + app (imagen local)
GRAFANA_ADMIN_PASSWORD='<elegir>' ./scripts/deploy-local.sh
./scripts/generate-traffic.sh            # tráfico de ejemplo durante 5 min
#    App http://localhost:30080 · Grafana http://localhost:30300 · Prometheus http://localhost:30090

# 2. Jenkins + SonarQube configurados automáticamente (usuario, credenciales y job "actividad-1-cd")
SONAR_ADMIN_PASSWORD='<admin de SonarQube>' DOCKERHUB_USER='<usuario>' DOCKERHUB_TOKEN='<token>' \
  SNYK_TOKEN='<opcional>' ./scripts/prepare-jenkins.sh
#    Jenkins http://localhost:8080 (admin / jenkins/secrets/admin-password) → actividad-1-cd → Build with Parameters

# 3. GitHub Actions: Settings → Secrets and variables → Actions
#    secrets: SNYK_TOKEN, SONAR_TOKEN · variables: SONAR_HOST_URL, SONAR_ORGANIZATION, SONAR_PROJECT_KEY
```
