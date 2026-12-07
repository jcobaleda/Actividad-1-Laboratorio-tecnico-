# Informe de seguridad – DevOps Tasks App

**Fase:** 2 – Integración de seguridad en el pipeline CI/CD
**Herramientas:** SonarQube (SAST), Snyk (SCA + SAST + contenedor), npm audit, Trivy
**Fecha del análisis:** 06-12-2026

---

## 1. Resumen ejecutivo

| Herramienta | Qué analiza | Dónde corre | Resultado inicial | Resultado final |
|---|---|---|---|---|
| **SonarQube** (Community, local) | Código fuente propio: bugs, vulnerabilidades, *security hotspots*, *code smells*, cobertura | Jenkins (stage 3a) y GitHub Actions (job `sonarqube`) | Quality Gate **PASSED**, pero **4 bugs** (fiabilidad **C**) | Quality Gate **PASSED**, **0 bugs**, todas las calificaciones en **A** |
| **npm audit** | Dependencias npm contra la base de GitHub Advisory | GitHub Actions (step 6) | 0 vulnerabilidades en producción · 18 *moderate* en dependencias de desarrollo | Sin cambios (ver §3.2) |
| **Snyk** | Dependencias (`snyk test`), código (`snyk code`), imagen (`snyk container`) | GitHub Actions (job `snyk`) y Jenkins (stages 3b y 5b) | Pendiente de ejecución con el token del autor (§3.3) | — |
| **Trivy** | Imagen Docker final (SO Alpine + `node_modules`) | Jenkins (stage 5a) | Ver último build de Jenkins (§3.4) | — |

Conclusión: el código propio no tiene vulnerabilidades ni *hotspots*; los únicos hallazgos de SonarQube eran defectos de fiabilidad y accesibilidad del frontend, ya corregidos. Las dependencias que llegan a la imagen de producción (Express y prom-client) no tienen vulnerabilidades conocidas.

---

## 2. Cómo se integran las herramientas en el pipeline

```mermaid
flowchart LR
    subgraph CI[GitHub Actions – ci.yml]
      T[Build & Test<br/>lint + jest + npm audit] --> S1[SonarQube<br/>Quality Gate]
      T --> K1[Snyk test / code<br/>SARIF → Code scanning]
      T --> D1[docker build + smoke test]
    end
    subgraph CD[Jenkins – Jenkinsfile]
      V[2. lint + tests + cobertura] --> P{{3. Seguridad del código}}
      P --> S2[3a. SonarQube<br/>qualitygate.wait]
      P --> K2[3b. Snyk dependencias<br/>gate HIGH/CRITICAL]
      S2 & K2 --> B[4. docker build]
      B --> I{{5. Escanear imagen}}
      I --> TR[5a. Trivy<br/>gate CRITICAL con parche]
      I --> K3[5b. Snyk Container]
      TR & K3 --> PU[6. docker push] --> DE[7. kubectl apply] --> MO[8. ServiceMonitor + alertas]
    end
    CI -->|main en verde| CD
```

**Gates (bloquean el pipeline):**

| Gate | Condición de fallo | Dónde |
|---|---|---|
| Quality Gate de SonarQube ("Sonar way") | Cobertura de código nuevo < 80 %, cualquier bug/vulnerabilidad nueva, hotspots sin revisar, duplicación > 3 % | CI + CD (`-Dsonar.qualitygate.wait=true`) |
| Snyk | Vulnerabilidad **HIGH** o **CRITICAL** en dependencias | CI + CD (`--severity-threshold=high`) |
| npm audit | Vulnerabilidad **HIGH** o superior en dependencias de producción | CI |
| Trivy | CVE **CRITICAL** en la imagen con parche disponible (`--ignore-unfixed`) | CD |
| Cobertura Jest | Cobertura de líneas < 80 % | CI + CD |

En Jenkins el parámetro `SECURITY_GATES=false` permite ejecutar los análisis en modo informativo (útil al incorporar una herramienta nueva sin frenar las entregas).

Todos los reportes quedan como evidencia: `snyk-*.json` y `trivy-image.json` se archivan en cada build de Jenkins; en GitHub Actions se publican como artefacto `snyk-reports` y como alertas SARIF en *Security → Code scanning*.

---

## 3. Resultados

### 3.1 SonarQube – análisis estático (SAST)

Servidor: SonarQube Community (contenedor `sonarqube:community` de `jenkins/docker-compose.yml`). Perfil de calidad: *Sonar way* para JavaScript, HTML y CSS. Configuración en [`sonar-project.properties`](../sonar-project.properties).

**Análisis 1 (código de la fase 1):**

| Métrica | Valor |
|---|---|
| Quality Gate | ✅ PASSED |
| Bugs | **4** (fiabilidad **C**) |
| Vulnerabilidades | 0 (seguridad **A**) |
| Security hotspots | 0 |
| Code smells | 0 (mantenibilidad **A**) |
| Cobertura | 96,3 % |
| Duplicación | 0,0 % |
| Líneas de código | 195 |

Hallazgos:

| # | Severidad | Regla | Archivo:línea | Descripción | Riesgo |
|---|---|---|---|---|---|
| 1 | Major · Bug | `javascript:S9383` | `public/app.js:31` | Promesa de `load()` sin `await` ni `.catch` dentro de `api()` | Si la API falla, el error se pierde y la lista queda desactualizada sin aviso |
| 2 | Major · Bug | `javascript:S9383` | `public/app.js:36` | Promesa de `api('POST', …)` sin manejar en el envío del formulario | El campo se vaciaba aunque la tarea no se hubiera creado (pérdida de datos para el usuario) |
| 3 | Major · Bug | `javascript:S9383` | `public/app.js:40` | `load()` inicial sin manejar | *Unhandled promise rejection* en el navegador |
| 4 | Major · Bug | `Web:InputWithoutLabelCheck` | `public/index.html:22` | `<input>` sin `<label>` asociado | Accesibilidad: lectores de pantalla no anuncian el campo |

**Correcciones aplicadas:**
- `api()` y `load()` comprueban `res.ok` y lanzan un error si la respuesta no es 2xx; todas las llamadas terminan en `.catch(report)`.
- El campo de título solo se limpia cuando la tarea se creó correctamente.
- Se añadió `<label for="title">` (visualmente oculto) y `aria-label` en las casillas y botones de cada tarea.
- Además, de forma preventiva en el backend: `app.disable('x-powered-by')` (no revelar el framework, regla S5689) y límite de 10 kB en el cuerpo JSON (mitiga abuso de memoria).

**Análisis 2 (tras las correcciones):**

| Métrica | Antes | Después |
|---|---|---|
| Quality Gate | PASSED | ✅ PASSED |
| Bugs | 4 (C) | **0 (A)** |
| Vulnerabilidades | 0 (A) | 0 (A) |
| Security hotspots | 0 | 0 |
| Code smells | 0 (A) | 0 (A) |
| Cobertura | 96,3 % | 96,3 % |

### 3.2 npm audit – dependencias

```
npm audit --omit=dev   →  found 0 vulnerabilities
npm audit (todas)      →  18 moderate severity vulnerabilities
```

| Paquete | Severidad | Advisory | Origen | Llega a producción |
|---|---|---|---|---|
| `minimatch` 7.0.0 – 11.0.7 | Moderate | GHSA-g3hv-75wg-m249 (DoS por expansión de patrones), GHSA-c859-jr93-m5j4 (`escape()` incorrecto) | Transitiva de `jest` → `glob` / `test-exclude` | ❌ No |
| 17 paquetes de `jest` (`babel-jest`, `jest-snapshot`, `@jest/transform`…) | Moderate | Dependen de la versión vulnerable de `minimatch` | `devDependencies` | ❌ No |

**Análisis de riesgo:** estas librerías solo se usan para ejecutar las pruebas; el `Dockerfile` instala con `npm ci --omit=dev`, así que no están en la imagen ni en el clúster. Además, la vulnerabilidad requiere que un atacante controle los patrones *glob*, cosa que no ocurre en una ejecución de pruebas. `npm audit fix --force` propone **bajar** Jest a 30.4.2, un cambio que rompe compatibilidad, por lo que se decidió **aceptar el riesgo temporalmente** y actualizar cuando Jest publique una versión con `minimatch` corregido.

### 3.3 Snyk – dependencias, código y contenedor

Integración configurada en:
- **GitHub Actions** (`ci.yml`, job `snyk`): `snyk test --all-projects --severity-threshold=high` (gate), `snyk test --dev` (reporte completo), `snyk code test` (SAST) y `snyk monitor` en `main` (vigilancia continua en app.snyk.io). Resultados en SARIF → pestaña *Security* del repositorio.
- **Jenkins** (stages 3b y 5b): mismo gate sobre dependencias más `snyk container test` de la imagen construida, con reportes JSON archivados.

> **Pendiente para la entrega:** añadir el secreto `SNYK_TOKEN` en GitHub y la credencial `snyk-token` en Jenkins, ejecutar los pipelines y pegar aquí la captura del job `snyk` y del proyecto en app.snyk.io. Resultado esperado, coherente con npm audit: 0 vulnerabilidades en dependencias de producción; los *moderate* de `minimatch` en el reporte `--dev`.

### 3.4 Trivy – imagen Docker

El stage 5a genera `trivy-image.json` (HIGH y CRITICAL) en cada build y bloquea si hay CVEs CRITICAL con parche disponible. La imagen parte de `node:22-alpine` (superficie mínima) y se ejecuta como usuario sin privilegios.

> **Pendiente para la entrega:** adjuntar el `trivy-image.json` del último build de Jenkins.

---

## 4. Seguridad en la configuración (Docker y Kubernetes)

| Control | Implementación | Riesgo mitigado |
|---|---|---|
| Imagen mínima multi-stage | `node:22-alpine`, solo dependencias de producción | Menos paquetes = menos CVEs |
| Usuario no root | `USER node` en Dockerfile; `runAsNonRoot: true`, `runAsUser: 1000` | Escalada si el proceso es comprometido |
| Sin escalada de privilegios | `allowPrivilegeEscalation: false`, `capabilities.drop: [ALL]` | Uso de binarios setuid / capabilities del kernel |
| Sistema de archivos de solo lectura | `readOnlyRootFilesystem: true` | Persistencia de malware o modificación del código en el pod |
| Perfil seccomp | `seccompProfile: RuntimeDefault` | Llamadas al sistema peligrosas |
| Sin token de la API de K8s | `automountServiceAccountToken: false` | Movimiento lateral hacia el API server |
| Límites de recursos | `requests`/`limits` de CPU y memoria | Un pod no puede agotar el nodo (DoS) |
| Secretos fuera del repositorio | Credenciales de Jenkins, secretos de GitHub, `--set grafana.adminPassword` | Fuga de credenciales en git |
| Tags inmutables | `<build>-<sha>` en cada imagen | Trazabilidad y *rollback* seguro |

---

## 5. Recomendaciones de mejora

| Prioridad | Recomendación | Motivo |
|---|---|---|
| Alta | Activar **protección de rama** en `main` exigiendo los checks `SAST – SonarQube` y `SCA – Snyk` | Hoy los gates fallan el pipeline, pero nada impide hacer *merge* si alguien lo fuerza |
| Alta | Actualizar Jest cuando publique una versión con `minimatch` ≥ 11.0.8 (o usar `overrides` en `package.json` tras validar las pruebas) | Cerrar las 18 *moderate* de desarrollo |
| Media | Añadir **escaneo de secretos** (Gitleaks o GitHub Secret Scanning + push protection) | Ninguna herramienta actual detecta tokens subidos por error |
| Media | Añadir **Helmet** al servidor Express (CSP, HSTS, `X-Content-Type-Options`, etc.) | Cabeceras de seguridad HTTP para el frontend |
| Media | **NetworkPolicy** en `devops-lab` permitiendo solo tráfico de entrada al puerto 3000 y *scrape* desde `monitoring` | Segmentación de red dentro del clúster |
| Media | Firmar las imágenes (cosign) y verificar la firma en el despliegue | Garantizar que solo se despliegan imágenes construidas por el pipeline |
| Baja | Fijar la imagen base por *digest* y habilitar Dependabot/Renovate | Builds reproducibles y actualizaciones automáticas de dependencias |
| Baja | Proteger `/metrics` (solo accesible desde la red del clúster / NetworkPolicy) | Las métricas pueden revelar información de uso |
| Baja | Habilitar autenticación y HTTPS en SonarQube/Jenkins fuera del laboratorio (DinD sin TLS y Sonar con H2 son solo para local) | Endurecer las herramientas del propio pipeline |
