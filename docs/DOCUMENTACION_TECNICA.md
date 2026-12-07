# Documentación Técnica – Entregable 1
## Estructuración e implementación de pipelines CI/CD

**Proyecto:** DevOps Tasks App
**Fase:** 1 de 3 — Pipelines CI (GitHub Actions) y CD (Jenkins)
**Repositorio:** `https://github.com/jcobaleda/activada_3_laboratorio`
**Autor:** Jonathan Cobaleda Cabrera · **Fecha:** 28-11-2026

---

## Índice
1. [Introducción y objetivo](#1-introducción-y-objetivo)
2. [Selección de tecnologías alineadas con el ciclo de vida del software](#2-selección-de-tecnologías-alineadas-con-el-ciclo-de-vida-del-software)
3. [Arquitectura e integración](#3-arquitectura-e-integración)
4. [Diseño de los pipelines](#4-diseño-de-los-pipelines)
5. [Aporte de cada herramienta a la eficiencia operativa y la colaboración](#5-aporte-de-cada-herramienta-a-la-eficiencia-operativa-y-la-colaboración)
6. [Relación con escenarios reales](#6-relación-con-escenarios-reales)
7. [Evidencias](#7-evidencias)
8. [Conclusiones y próximos pasos](#8-conclusiones-y-próximos-pasos)

---

## 1. Introducción y objetivo

El objetivo de esta fase es automatizar el camino que recorre un cambio de código desde que el desarrollador hace `git push` hasta que existe un artefacto desplegable (imagen Docker) publicado en un registro, listo para ejecutarse en un clúster de Kubernetes.

Se implementan dos pipelines con responsabilidades separadas:

| Pipeline | Herramienta | Pregunta que responde |
|---|---|---|
| **CI – Integración Continua** | GitHub Actions | *¿Este cambio es correcto y se puede integrar?* |
| **CD – Entrega Continua** | Jenkins | *¿Cómo empaqueto, publico y despliego la versión aprobada?* |

La aplicación es una API REST de tareas con frontend estático, construida con Node.js/Express. Es deliberadamente sencilla para que el foco esté en el proceso de entrega, pero incluye lo necesario para un despliegue real: endpoint `/health`, apagado ordenado ante `SIGTERM`, configuración por variables de entorno y pruebas automatizadas.

---

## 2. Selección de tecnologías alineadas con el ciclo de vida del software

Cada herramienta se eligió para cubrir una etapa concreta del ciclo de vida (Plan → Code → Build → Test → Release → Deploy → Operate → Monitor).

| Etapa | Tecnología | Justificación | Alternativas consideradas |
|---|---|---|---|
| **Code** | **Git + GitHub** | Estándar de facto; *pull requests* con revisión de pares, protección de ramas e integración nativa con Actions. | GitLab, Bitbucket |
| **Code** | **Node.js 22 LTS + Express** | Runtime LTS con soporte extendido; Express es minimalista y ampliamente conocido, lo que reduce la curva de aprendizaje del equipo. | Python/Flask, Java/Spring |
| **Build** | **npm (`npm ci`)** | `npm ci` instala exactamente lo que dice `package-lock.json`: compilaciones reproducibles e idénticas en la laptop, en Actions y en Jenkins. | yarn, pnpm |
| **Test** | **Jest + Supertest** | Jest ejecuta pruebas y mide cobertura sin configuración extra; Supertest prueba la API HTTP sin levantar un puerto real. | Mocha + Chai |
| **Test (calidad)** | **ESLint 9** | Análisis estático: detecta errores y fuerza un estilo común antes de la revisión humana. | SonarQube (se integrará en la fase de seguridad) |
| **Test (seguridad)** | **npm audit + Trivy** | `npm audit` revisa vulnerabilidades en dependencias; Trivy escanea la imagen completa (SO base + librerías). Es el primer paso de *shift-left security*. | Snyk, Grype |
| **CI** | **GitHub Actions** | Vive junto al código, no requiere servidor, se dispara en cada push/PR y muestra el resultado directamente en el PR. Gratis para repos públicos. | GitLab CI, CircleCI |
| **Release** | **Docker** | Empaqueta la app con su runtime: "si funciona en el contenedor, funciona en cualquier entorno". Base del despliegue en Kubernetes. | Podman, Buildpacks |
| **Release** | **Docker Hub** | Registro público gratuito, compatible con cualquier clúster. | GHCR, Amazon ECR, Harbor |
| **CD** | **Jenkins** | Orquestador autoalojado y muy extensible (1 800+ plugins). Permite controlar dónde se guardan credenciales y llegar a redes internas donde un runner en la nube no tiene acceso. Su *Pipeline as Code* (`Jenkinsfile`) queda versionado. | ArgoCD, Spinnaker, GitHub Actions |
| **Deploy / Operate** | **Kubernetes** | Orquestación de contenedores con *rolling updates*, autorreparación (probes) y escalado. Los manifiestos funcionan igual en minikube, kind, EKS, AKS o GKE → **entorno agnóstico**. | Docker Swarm, Nomad |
| **Monitor** | *Prometheus + Grafana* (fase 3) | El endpoint `/health` y las probes ya preparan la app para ser observada. | Datadog, ELK |

### ¿Por qué dos herramientas distintas para CI y CD?

Usar GitHub Actions para CI y Jenkins para CD refleja un escenario frecuente en empresas: **CI rápido y cercano al desarrollador** (feedback en minutos dentro del PR) y **CD controlado por operaciones** en infraestructura propia, donde se guardan las credenciales del registro y del clúster. Separar responsabilidades también limita el impacto de un fallo: un problema en Jenkins no impide que los desarrolladores sigan integrando y validando código.

---

## 3. Arquitectura e integración

### 3.1 Vista general

```mermaid
flowchart TB
    subgraph DEV["👩‍💻 Desarrollo"]
        A[Desarrollador] -->|commit| B[Repositorio local]
    end

    subgraph SCM["GitHub"]
        C[(Repositorio<br/>devops-tasks-app)]
        PR[Pull Request<br/>+ revisión]
    end

    subgraph CI["GitHub Actions — CI"]
        direction LR
        CI1[Checkout] --> CI2[npm ci] --> CI3[ESLint] --> CI4[Jest] --> CI5[npm audit] --> CI6[Docker build<br/>+ smoke test]
    end

    subgraph CD["Jenkins — CD"]
        direction LR
        J1[Clonar] --> J2[Verificar] --> J3[Build imagen] --> J4[Trivy] --> J5[Push]
    end

    subgraph REG["Registro"]
        R[(Docker Hub<br/>usuario/devops-tasks-app:tag)]
    end

    subgraph K8S["Kubernetes (cualquier proveedor)"]
        NS[Namespace devops-lab]
        DEP[Deployment<br/>2 réplicas · RollingUpdate]
        SVC[Service NodePort :30080]
        NS --- DEP --- SVC
    end

    B -->|git push| C
    C <--> PR
    C -->|evento push / PR| CI
    CI -->|estado ✔/✘| PR
    C -->|merge a main · webhook| CD
    J5 --> R
    R -->|kubectl apply<br/>DEPLOY=true| DEP
    U[Usuario final] -->|HTTP| SVC
```

### 3.2 Puntos de integración

| Integración | Mecanismo | Detalle |
|---|---|---|
| GitHub → Actions | Evento `push` / `pull_request` | Definido en el bloque `on:` de `ci.yml`. |
| Actions → GitHub (PR) | *Status checks* | Con protección de rama, el PR no se puede fusionar si CI falla. |
| GitHub → Jenkins | Webhook o ejecución manual | Jenkins clona con el paso `git` usando la rama del parámetro `BRANCH`. |
| Jenkins → Docker Hub | `docker login` + `docker push` | Token inyectado con `withCredentials`; nunca aparece en el código ni en el log. |
| Jenkins → Kubernetes | `kubectl` + `kubeconfig` | Archivo secreto inyectado. Cambiar de clúster = cambiar la credencial, no el pipeline. |
| Kubernetes → App | `readinessProbe` / `livenessProbe` sobre `/health` | El tráfico solo llega a pods sanos; los pods colgados se reinician solos. |

### 3.3 Trazabilidad de versiones

Cada imagen se etiqueta como `<BUILD_NUMBER>-<git short SHA>` (por ejemplo `17-a3f9c2e`). Así, a partir de un pod en producción se puede saber exactamente qué build de Jenkins lo produjo y qué commit contiene. Además, la versión se inyecta como `APP_VERSION` y se expone en `/health`.

---

## 4. Diseño de los pipelines

### 4.1 Pipeline CI — GitHub Actions (`.github/workflows/ci.yml`)

**Disparadores:** `push` a cualquier rama, `pull_request` hacia `main` y ejecución manual (`workflow_dispatch`).

| # | Stage / Step | Comando | Propósito | Si falla… |
|---|---|---|---|---|
| 1 | Checkout del código | `actions/checkout@v7` | Obtener el commit exacto que disparó el evento. | — |
| 2 | Configurar Node | `actions/setup-node@v7` + caché npm | Mismo runtime que producción; la caché reduce el tiempo de instalación. | — |
| 3 | **Instalación de dependencias** | `npm ci` | Instalación reproducible desde el *lockfile*. | Dependencias rotas o lockfile desincronizado. |
| 4 | **Análisis estático** *(opcional en la guía, incluido)* | `npm run lint` | Detectar errores de código y estilo. | Se bloquea el PR. |
| 5 | **Ejecución de pruebas** | `npm run test:coverage` | 8 pruebas de la API + umbral mínimo de cobertura del 80 % de líneas. | Se bloquea el PR. |
| 6 | Auditoría de dependencias | `npm audit --omit=dev --audit-level=high` | Rechazar dependencias de producción con vulnerabilidades altas o críticas. | Se bloquea el PR. |
| 7 | Publicar cobertura | `actions/upload-artifact@v7` | Reporte descargable desde la ejecución. | — |
| 8 | Validar imagen Docker *(job aparte)* | `docker build` + `curl /health` | Verificar que el `Dockerfile` construye y que el contenedor arranca. | Se detecta antes de llegar a Jenkins. |

**Decisiones de diseño:**
- **Matriz Node 22 y 24:** asegura compatibilidad con las dos versiones LTS vigentes.
- **`concurrency` con `cancel-in-progress`:** si alguien hace varios push seguidos, solo se valida el último, lo que ahorra minutos de cómputo.
- **`permissions: contents: read`:** principio de mínimo privilegio para el token del workflow.
- **`needs: build-and-test`:** no se gasta tiempo construyendo la imagen si las pruebas fallan (*fail fast*).

### 4.2 Pipeline CD — Jenkins (`Jenkinsfile`)

Pipeline declarativo con parámetros, para que el mismo archivo sirva a cualquier usuario de registro, rama o namespace.

| # | Stage | Qué hace | Por qué |
|---|---|---|---|
| 1 | **Clonar repositorio** | `git branch: BRANCH, url: REPO_URL`; calcula el SHA corto y el tag de imagen. | Fuente única de verdad; base de la trazabilidad. |
| 2 | Verificar | `npm ci && npm run lint && npm test` dentro de un contenedor `node:22-alpine`. | Defensa en profundidad: nunca publicar algo que no pase pruebas, aunque se ejecute Jenkins manualmente. El agente no necesita Node instalado. |
| 3 | **Construir imagen Docker** | `docker build` multi-stage con tag `BUILD-SHA` y `latest`. | Artefacto inmutable y versionado. |
| 4 | Escaneo de seguridad | Trivy, severidad HIGH/CRITICAL (no bloqueante en esta fase). | Visibilidad temprana de vulnerabilidades; se volverá bloqueante en la fase 2. |
| 5 | **Publicar imagen en registro** | `docker login` con token + `docker push` de ambos tags. | Dejar el artefacto disponible para cualquier clúster. |
| 6 | Desplegar *(opcional, `DEPLOY=true`)* | `kubectl apply` de namespace, deployment (con la imagen sustituida) y service; `rollout status`. | Entorno agnóstico: solo depende del `kubeconfig`. `rollout status` hace fallar el pipeline si los pods no quedan sanos. |
| — | `post` | `docker logout`, borrado de imágenes locales y `cleanWs()`. | Higiene del agente y no dejar sesiones abiertas. |

**Opciones globales:** `timeout` de 30 min, `disableConcurrentBuilds` (evita dos despliegues simultáneos), `buildDiscarder` (retiene 10 builds) y `timestamps` en el log.

### 4.3 Imagen Docker

- **Multi-stage:** la imagen final solo contiene dependencias de producción, lo que la hace más pequeña y con menos superficie de ataque.
- **`node:22-alpine`:** base mínima.
- **`USER node`:** el proceso no corre como root (reforzado en Kubernetes con `runAsNonRoot` y `allowPrivilegeEscalation: false`).
- **`HEALTHCHECK`:** Docker también puede detectar contenedores no sanos fuera de Kubernetes.
- **`.dockerignore`:** excluye pruebas, documentación y `node_modules` del contexto de build.

### 4.4 Manifiestos Kubernetes (`k8s/`)

- **Deployment** con 2 réplicas y `RollingUpdate` (`maxUnavailable: 0`, `maxSurge: 1`) → despliegues **sin caída del servicio**.
- **Requests/limits** de CPU y memoria → el *scheduler* ubica bien los pods y una fuga de memoria no tumba el nodo.
- **Probes** sobre `/health` → autorreparación.
- **Service NodePort** → acceso directo en clústeres locales (minikube/kind). En la nube se cambia a `LoadBalancer` o se añade un Ingress.

---

## 5. Aporte de cada herramienta a la eficiencia operativa y la colaboración

Este análisis se organiza con el modelo **CALMS** (Cultura, Automatización, Lean, Medición, Compartir) y las **Tres Vías** de *The DevOps Handbook* (flujo, retroalimentación y aprendizaje continuo).

### 5.1 Por herramienta

**GitHub (control de versiones y PR)**
- *Colaboración:* el *pull request* es el espacio donde Desarrollo, QA y Operaciones revisan el mismo cambio. La conversación queda junto al código.
- *Eficiencia:* las ramas protegidas convierten las reglas del equipo ("nadie fusiona sin pruebas verdes y una aprobación") en controles automáticos en lugar de acuerdos verbales.
- *Principio DevOps:* **Compartir**. El conocimiento queda versionado y visible para todos.

**GitHub Actions (CI)**
- *Eficiencia:* el desarrollador recibe en pocos minutos y dentro del PR la respuesta a "¿rompí algo?". Un defecto detectado al integrar cuesta mucho menos que uno detectado en producción.
- *Colaboración:* el estado ✔/✘ es un lenguaje común; el revisor no pierde tiempo en código que ni siquiera compila.
- *Principio DevOps:* **Segunda Vía (retroalimentación)** y **Automatización**. Integrar con frecuencia en lotes pequeños (Lean) reduce los conflictos de *merge*.

**ESLint, Jest y npm audit (calidad y seguridad automatizadas)**
- *Eficiencia:* las revisiones mecánicas (estilo, regresiones, CVEs) las hace la máquina; el humano revisa diseño y lógica.
- *Colaboración:* las reglas de estilo y el umbral de cobertura son acuerdos explícitos del equipo, versionados en `eslint.config.js` y `package.json`.
- *Principio DevOps:* **Shift-left**. La calidad y la seguridad se incorporan desde el inicio, no como una puerta al final.

**Docker**
- *Eficiencia:* elimina el clásico "en mi máquina funciona". La misma imagen pasa por CI, Jenkins y Kubernetes; lo que se probó es exactamente lo que se despliega.
- *Colaboración:* el `Dockerfile` es un contrato entre Desarrollo (qué necesita la app) y Operaciones (cómo se ejecuta).
- *Principio DevOps:* **Infraestructura inmutable** y **Primera Vía (flujo)**.

**Jenkins (CD)**
- *Eficiencia:* convierte una secuencia manual propensa a errores (build, tag, login, push, kubectl) en una ejecución de un clic, repetible y auditable. El historial de builds indica quién desplegó qué y cuándo.
- *Colaboración:* el `Jenkinsfile` está en el mismo repositorio, así que Desarrollo puede proponer cambios al proceso de entrega por PR y Operaciones los revisa. El *pipeline* deja de ser una caja negra de un solo administrador.
- *Seguridad operativa:* las credenciales viven en el almacén de Jenkins y se inyectan solo durante el stage que las necesita.
- *Principio DevOps:* **Pipeline as Code**, **Automatización** y **Medición** (duración de cada stage visible en *Stage View*).

**Kubernetes**
- *Eficiencia:* los *rolling updates* permiten desplegar en horario laboral sin ventanas de mantenimiento; las probes reinician solas las instancias que fallan, lo que reduce el MTTR.
- *Colaboración:* los manifiestos YAML describen el estado deseado de forma declarativa y revisable por PR, igual que el código.
- *Principio DevOps:* **Tercera Vía**. Hace seguro experimentar porque un despliegue defectuoso se revierte con `kubectl rollout undo`.

### 5.2 Impacto esperado en métricas DORA

| Métrica DORA | Cómo la mejora este diseño |
|---|---|
| **Frecuencia de despliegue** | Desplegar pasa a ser un clic en Jenkins; nada impide hacerlo varias veces al día. |
| **Lead time de cambios** | CI en minutos + CD automatizado acortan el tiempo de commit a producción de días a horas. |
| **Tasa de fallos en cambios** | Lint, pruebas, cobertura mínima, auditoría y smoke test filtran defectos antes del despliegue. |
| **Tiempo de restauración (MTTR)** | Tags inmutables + `rollout undo` + probes permiten volver a la versión anterior en segundos. |

---

## 6. Relación con escenarios reales

**Escenario 1 — Fintech o banco con requisitos de cumplimiento.**
Las entidades reguladas suelen exigir que las credenciales de producción no salgan de su red y que cada despliegue sea auditable. Este diseño responde a eso: CI en la nube (GitHub Actions) para la velocidad del desarrollador, y CD en un Jenkins interno que guarda los secretos y deja un registro de cada ejecución. Es un patrón común en bancos que modernizan su entrega sin abandonar su infraestructura on-premise.

**Escenario 2 — Startup o e-commerce con despliegues frecuentes.**
Una tienda en línea no puede detenerse para desplegar durante una temporada de alta demanda. Con `RollingUpdate` y `maxUnavailable: 0`, Kubernetes reemplaza los pods de uno en uno y solo envía tráfico a los que pasan la `readinessProbe`. El equipo puede desplegar una corrección en minutos sin afectar a los clientes.

**Escenario 3 — Migración entre nubes o estrategia multinube.**
Como el CD solo depende de un `kubeconfig` y de un registro estándar, la misma definición sirve para un clúster local de pruebas (minikube/kind), uno de staging en AKS y producción en EKS. Esto evita depender de un único proveedor y facilita entornos efímeros por rama.

**Escenario 4 — Equipo distribuido.**
En un equipo con personas en varias zonas horarias, nadie tiene que esperar a "la persona que sabe desplegar". El proceso está escrito en el `Jenkinsfile`, las reglas de calidad en el repositorio y el estado de cada cambio en el PR. Esto reduce la dependencia de individuos y el conocimiento tribal.

**Incidente de referencia.**
El incidente de CrowdStrike de julio de 2024, en el que una actualización defectuosa distribuida de forma masiva dejó inoperativos millones de equipos Windows, ilustra por qué importan las pruebas automatizadas, los despliegues graduales y la capacidad de revertir rápido. Son exactamente los mecanismos que este pipeline empieza a introducir (pruebas obligatorias, *rolling update*, tags inmutables para *rollback*).

---

## 7. Evidencias

Capturas tomadas sobre un pull request de la rama `feature/jenkins-local` (CI run #7) y el build #1 de Jenkins (commit `df62190`).

### 7.1 GitHub Actions — ejecución exitosa
Los dos jobs de la matriz *Build & Test* (Node 20 y 22) y *Validar imagen Docker* terminan en verde.

![GitHub Actions – ejecución exitosa](img/github-actions.png)

### 7.2 Steps del job CI
Detalle del job *Build & Test (Node 22)*: los 7 steps del `ci.yml` en verde.

![Steps del job CI](img/github-actions-steps.png)

### 7.3 Status checks en el PR
El PR muestra los 6 checks aprobados (eventos `push` y `pull_request`) antes de poder integrarse a `main`.

![Status checks del PR](img/pr-checks.png)

### 7.4 Jenkins — Stage View
Build #1 del `Jenkinsfile`: stages 1 a 5 en verde; el stage 6 se omite porque `DEPLOY=false`.

![Jenkins Stage View](img/jenkins-stages.png)

### 7.5 Jenkins — `docker push`
Consola del stage 5: se publican los tags `1-df62190` y `latest` con el mismo digest.

![Consola de Jenkins en docker push](img/jenkins-push.png)

### 7.6 Docker Hub — imagen publicada
Repositorio `jcobaleda/devops-tasks-app` con los tags `latest` y `1-df62190`.

![Imagen publicada en Docker Hub](img/dockerhub.png)

Resultado local de las pruebas:

```
Test Suites: 1 passed, 1 total
Tests:       8 passed, 8 total
Cobertura de líneas: 100 %  (umbral exigido: 80 %)
```

---

## 8. Conclusiones y próximos pasos

En esta fase se obtuvo un flujo automatizado y versionado de punta a punta: cada cambio se valida en minutos, solo el código verificado se convierte en una imagen inmutable y trazable, y esa imagen puede desplegarse en cualquier clúster de Kubernetes sin modificar el pipeline. La separación CI (GitHub Actions) / CD (Jenkins) equilibra la velocidad del desarrollador con el control operativo.

**Fase 2 — Seguridad e implementación en K8s:** convertir Trivy en bloqueante para CVEs críticos, añadir SonarQube (SAST) y escaneo de secretos (Gitleaks), y ejecutar el despliegue real en el clúster.

**Fase 3 — Monitoreo:** exponer métricas en `/metrics` (prom-client), recolectarlas con Prometheus, visualizarlas en Grafana y definir alertas sobre latencia, errores y reinicios de pods.

---

### Referencias
- Kim, G., Humble, J., Debois, P., Willis, J. (2016). *The DevOps Handbook*. IT Revolution.
- Forsgren, N., Humble, J., Kim, G. (2018). *Accelerate*. IT Revolution. (métricas DORA)
- Documentación de GitHub Actions: https://docs.github.com/actions
- Documentación de Jenkins Pipeline: https://www.jenkins.io/doc/book/pipeline/
- Documentación de Kubernetes: https://kubernetes.io/docs/
- Docker – Buenas prácticas de Dockerfile: https://docs.docker.com/build/building/best-practices/
