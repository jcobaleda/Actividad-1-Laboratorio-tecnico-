# Informe de seguridad – Actividad 1

**Fase:** 2 – Seguridad dentro del pipeline CI/CD
**Herramientas:** SonarQube, Snyk, npm audit y Trivy
**Fecha del análisis:** 06-12-2026

---

## 1. En pocas palabras

Revisamos la aplicación desde tres ángulos: **el código que escribimos**, **las librerías de terceros que usamos** y **la imagen Docker** con la que se despliega. Cada ángulo lo cubre una herramienta distinta, y cada una encontró algo que las otras no veían.

| Herramienta | ¿Qué revisa? | ¿Qué encontró al principio? | ¿Cómo quedó? |
|---|---|---|---|
| **SonarQube** | Nuestro código: errores de programación, fallos de seguridad y calidad en general | **4 errores** en la página web (calificación de fiabilidad **C**). Ningún fallo de seguridad | **0 errores**, calificación **A** en todo |
| **npm audit** | Las librerías que instalamos con npm | Ningún problema en lo que llega a producción. 18 avisos de nivel medio en herramientas que solo se usan para las pruebas | Sin cambios: el riesgo es bajo y se explica en §3.2 |
| **Snyk** | Librerías, código e imagen, con su propia base de datos de vulnerabilidades | Configurado en los dos pipelines; falta ejecutarlo con el token personal del autor | — |
| **Trivy** | La imagen Docker completa: sistema operativo y todo lo que viene dentro | **49 vulnerabilidades**, una de ellas **crítica**. Ninguna estaba en nuestro código: todas venían de un programa (npm) incluido en la imagen base | **0 vulnerabilidades** |

**Conclusión:** nuestro código y las librerías que usa la app están limpios. Los problemas reales eran dos:
1. Algunos errores en la página web que podían hacer que un usuario perdiera lo que había escrito sin enterarse.
2. Un programa que venía de serie en la imagen base, que la app no usa en producción y que traía vulnerabilidades conocidas.

Los dos están corregidos y verificados con un segundo análisis.

> **Algunas palabras que aparecen en el informe**
> - **Vulnerabilidad (CVE):** un fallo de seguridad conocido y publicado, con un número que lo identifica (por ejemplo, CVE-2026-137199).
> - **Severidad:** qué tan grave es. De menor a mayor: *LOW* (baja), *MEDIUM* (media), *HIGH* (alta) y *CRITICAL* (crítica).
> - **Gate o "puerta de calidad":** una regla que **detiene el pipeline** si no se cumple, para que lo que tiene problemas no llegue a producción.
> - **Dependencia:** una librería hecha por otras personas que nuestra app usa.
> - **Imagen base:** la imagen Docker de partida (`node:22-alpine`) sobre la que se construye la de la app.

---

## 2. Dónde entra cada herramienta en el pipeline

La seguridad no es un paso aparte al final: está repartida a lo largo del camino que recorre cada cambio, desde que se sube a GitHub hasta que se despliega.

```mermaid
flowchart LR
    subgraph CI[GitHub Actions: al subir un cambio]
      T[Pruebas y<br/>npm audit] --> S1[SonarQube<br/>revisa el código]
      T --> K1[Snyk<br/>revisa las librerías]
      T --> D1[Construye la imagen<br/>y comprueba que arranca]
    end
    subgraph CD[Jenkins: antes de publicar y desplegar]
      V[Pruebas] --> S2[SonarQube]
      V --> K2[Snyk]
      S2 & K2 --> B[Construye la imagen]
      B --> TR[Trivy<br/>revisa la imagen]
      B --> K3[Snyk<br/>revisa la imagen]
      TR & K3 --> PU[Publica en Docker Hub] --> DE[Despliega en Kubernetes] --> MO[Activa el monitoreo]
    end
    CI -->|todo en verde| CD
```

**Las "puertas" que detienen el pipeline:**

| Herramienta | El pipeline se detiene si… | Dónde se aplica |
|---|---|---|
| SonarQube | El código nuevo tiene errores o fallos de seguridad, quedan alertas sin revisar, las pruebas cubren menos del 80 % o hay más de un 3 % de código duplicado | GitHub Actions y Jenkins |
| Snyk | Alguna librería tiene una vulnerabilidad alta o crítica | GitHub Actions y Jenkins |
| npm audit | Alguna librería de producción tiene una vulnerabilidad alta o crítica | GitHub Actions |
| Trivy | La imagen tiene una vulnerabilidad crítica **que ya tiene solución publicada** | Jenkins |
| Pruebas (Jest) | Las pruebas cubren menos del 80 % del código | GitHub Actions y Jenkins |

**¿Por qué no detener el pipeline por cualquier aviso?** Porque un pipeline que falla por todo acaba ignorándose o desactivándose. Se frena solo ante lo grave y lo demás queda registrado en los reportes. Además, Jenkins tiene un interruptor (`SECURITY_GATES`) para probar una herramienta nueva "en modo observación" sin bloquear las entregas.

**Todo queda guardado como evidencia:** Jenkins archiva los reportes de Snyk y Trivy en cada ejecución, y GitHub los publica como descarga y en la pestaña *Security* del repositorio.

---

## 3. Resultados de cada herramienta

### 3.1 SonarQube: revisión del código

SonarQube lee el código sin ejecutarlo y busca errores típicos, fallos de seguridad y malas prácticas. Usamos sus reglas estándar ("Sonar way") para JavaScript, HTML y CSS. La configuración está en [`sonar-project.properties`](../sonar-project.properties).

**Primer análisis (código tal como venía de la fase 1):**

| Qué mide | Resultado |
|---|---|
| Puerta de calidad | ✅ Aprobada |
| Errores (bugs) | **4** (calificación **C**) |
| Fallos de seguridad | 0 (calificación **A**) |
| Puntos sensibles a revisar | 0 |
| Problemas de mantenibilidad | 0 (calificación **A**) |
| Código cubierto por pruebas | 96,3 % |
| Código duplicado | 0 % |
| Líneas de código | 195 |

**Los 4 errores encontrados, todos en la página web:**

| # | Dónde | Qué pasaba | Por qué importa |
|---|---|---|---|
| 1 | `public/app.js`, línea 31 | Después de cada cambio, la página recargaba la lista sin comprobar si algo había fallado | Si el servidor fallaba, la lista quedaba desactualizada y nadie se enteraba |
| 2 | `public/app.js`, línea 36 | Al crear una tarea, el campo de texto se vaciaba **antes** de saber si se había guardado | Si fallaba, el usuario perdía lo que había escrito sin ningún aviso |
| 3 | `public/app.js`, línea 40 | La carga inicial de la lista no controlaba errores | El navegador mostraba errores sin manejar |
| 4 | `public/index.html`, línea 22 | El campo de texto no tenía una etiqueta descriptiva | Las personas que usan lectores de pantalla no sabían para qué servía el campo |

Ninguna prueba automática los había detectado, porque las pruebas cubren el servidor y no la página web. Por eso vale la pena tener una herramienta que revise todo el código.

**Qué corregimos:**
- La página ahora comprueba la respuesta del servidor en cada acción y, si algo falla, lo registra en vez de ignorarlo.
- El campo de texto solo se vacía cuando la tarea se guardó de verdad.
- Añadimos etiquetas descriptivas al campo, a las casillas y a los botones, para que funcionen con lectores de pantalla.
- Aprovechamos para reforzar el servidor: ya no revela qué tecnología usa (una pista menos para un atacante) y rechaza peticiones de más de 10 kB (así nadie puede saturarlo enviando datos enormes).

**Segundo análisis (después de las correcciones):**

| Qué mide | Antes | Después |
|---|---|---|
| Puerta de calidad | Aprobada | ✅ Aprobada |
| Errores (bugs) | 4 (C) | **0 (A)** |
| Fallos de seguridad | 0 (A) | 0 (A) |
| Puntos sensibles a revisar | 0 | 0 |
| Problemas de mantenibilidad | 0 (A) | 0 (A) |
| Código cubierto por pruebas | 96,3 % | 96,3 % |

Así lo muestra SonarQube. La gráfica de actividad refleja la bajada de 4 a 0 errores entre las versiones 1.0.0 y 1.1.0:

![Resumen de SonarQube](img/sonarqube.png)

![Actividad de SonarQube](img/sonarqube-activity.png)

### 3.2 npm audit: las librerías que usamos

npm audit compara nuestras librerías con una base pública de vulnerabilidades conocidas.

```
Librerías de producción (las que usa la app)  →  0 vulnerabilidades
Todas las librerías (incluidas las de pruebas) →  18 vulnerabilidades de nivel medio
```

| Librería | Gravedad | Problema | ¿De dónde viene? | ¿Llega a producción? |
|---|---|---|---|---|
| `minimatch` | Media | Con un patrón de búsqueda malicioso se puede bloquear el programa | Es una pieza interna de Jest, la herramienta de pruebas | ❌ No |
| 17 piezas de Jest | Media | Usan la versión afectada de `minimatch` | Herramientas de pruebas | ❌ No |

**¿Es un riesgo real?** Muy bajo, por tres motivos:
1. Estas librerías **solo se usan para ejecutar las pruebas**. La imagen de producción se construye sin ellas, así que no están en el servidor.
2. Para aprovechar el fallo, alguien tendría que controlar los patrones que usan las pruebas, y eso no ocurre.
3. La "solución automática" que propone npm es **volver a una versión anterior** de Jest, y eso rompería las pruebas.

**Decisión:** aceptamos el riesgo por ahora y actualizaremos Jest cuando publique una versión corregida.

### 3.3 Snyk: segunda opinión sobre librerías, código e imagen

Snyk tiene su propia base de datos de vulnerabilidades, revisada por su equipo, y además sugiere a qué versión actualizar para resolver cada problema. Está configurado en los dos pipelines:
- **GitHub Actions:** revisa las librerías (y detiene el pipeline si hay algo grave), revisa el código y publica los resultados en la pestaña *Security* del repositorio. En la rama `main`, además, deja el proyecto "en vigilancia" en snyk.io para avisar si aparece una vulnerabilidad nueva, aunque nadie haya tocado el código.
- **Jenkins:** revisa las librerías antes de construir la imagen y la imagen ya construida. Guarda los reportes en cada ejecución.

> **Pendiente para la entrega:** añadir el token de Snyk en GitHub (`SNYK_TOKEN`) y en Jenkins (`snyk-token`), ejecutar los pipelines y pegar aquí las capturas. Por lo que mostró npm audit, se espera que no haya problemas en las librerías de producción y que aparezcan los mismos avisos medios de `minimatch` en las de pruebas.

### 3.4 Trivy: revisión de la imagen Docker

Trivy revisa **todo lo que va dentro de la imagen**, no solo nuestro código. En Jenkins, el pipeline se detiene si encuentra una vulnerabilidad crítica que ya tenga solución publicada.

**Primer análisis (imagen original, basada en `node:22-alpine`):**

| Parte de la imagen | Críticas | Altas | Medias | Bajas |
|---|---|---|---|---|
| Sistema operativo (Alpine) | 0 | 0 | 0 | 0 |
| Programas de Node.js | **1** | **32** | 15 | 1 |

**¿De dónde salían las 49 vulnerabilidades?** Ninguna era de nuestra app. Todas estaban en **npm**, el instalador de librerías de Node.js, que viene incluido en la imagen base. Lo necesitamos para *construir* la imagen, pero no para *ejecutar* la app. Las más importantes:

| Gravedad | Pieza afectada | Problema, en palabras simples | Versión con la corrección |
|---|---|---|---|
| **Crítica** | `cross-spawn` | Permite ejecutar comandos no autorizados al lanzar ciertos archivos | 7.1.0 |
| Alta (17 casos) | `tar` | Fallos al descomprimir archivos que pueden aprovecharse con un archivo manipulado | 8.0.0 |
| Alta (5 casos) | `brace-expansion` | Un texto preparado a propósito puede bloquear el programa | 2.1.6 |
| Alta | `ip-address` | Interpreta mal algunas direcciones IP; podría usarse para engañar al servidor y que haga peticiones no deseadas | 10.3.1 |
| Alta | `sigstore` | Acepta certificados que debería rechazar | 4.1.1 |
| Alta | `picomatch` | Un patrón de búsqueda malicioso puede dejar el programa colgado | 4.0.4 |
| Alta | `pacote` | Un dato manipulado puede bloquear el programa | 21.5.1 |

**¿Por qué importaba si la app no usa npm?**
- Con la puerta de seguridad activa, la vulnerabilidad crítica **habría bloqueado el despliegue** en Jenkins.
- Si alguien lograra entrar al contenedor, tendría a mano un programa con fallos conocidos.
- Tener decenas de avisos "que no importan" esconde los que sí importan.

**Qué corregimos:** en el [`Dockerfile`](../Dockerfile), la imagen final ahora **borra npm** (y sus herramientas asociadas, npx y corepack). Las librerías de la app se instalan en un paso anterior de la construcción y la app arranca directamente con `node`, así que no se pierde nada.

**Segundo análisis (imagen corregida):**

```
Sistema operativo            → 0 vulnerabilidades
Programas de Node.js         → 0 vulnerabilidades
Puerta de seguridad (Trivy)  → superada
```

La nueva imagen se desplegó en Kubernetes **sin cortar el servicio**: los pods se reemplazaron uno a uno, y el cambio se ve en el dashboard de Grafana.

---

## 4. Protecciones en Docker y Kubernetes

Además de revisar el código y la imagen, la forma en que se ejecuta la app limita el daño que podría hacer alguien que lograra atacarla:

| Protección | Qué hicimos | De qué nos protege |
|---|---|---|
| Imagen mínima | Solo lo necesario para ejecutar la app, sin herramientas de desarrollo ni npm | Menos programas = menos fallos posibles (pasamos de 49 a 0) |
| Sin permisos de administrador | La app se ejecuta con un usuario normal, nunca como *root* | Si alguien toma el control de la app, no puede manejar el sistema |
| Sin forma de ganar permisos | Se bloquea cualquier intento de elevar privilegios y se quitan todos los permisos especiales del sistema | Que un atacante "escale" a más poder del que tiene la app |
| Archivos de solo lectura | Dentro del contenedor no se puede modificar ni crear ningún archivo | Que alguien deje programas maliciosos o cambie el código |
| Filtro de operaciones del sistema | Se usa el perfil de seguridad estándar de Kubernetes (seccomp) | Que se usen funciones del sistema peligrosas |
| Sin acceso a Kubernetes | La app no recibe credenciales para hablar con el clúster | Que desde la app se ataque al resto del clúster |
| Límites de CPU y memoria | Cada pod tiene un máximo de recursos | Que un pod descontrolado deje sin recursos al resto |
| Contraseñas fuera del código | Las credenciales viven en Jenkins, en los secretos de GitHub o se pasan al instalar | Que una contraseña acabe publicada en el repositorio |
| Versiones identificables | Cada imagen lleva el número de ejecución y el commit (por ejemplo, `12-a1b2c3d`) | Saber exactamente qué hay desplegado y volver atrás rápido si algo falla |

---

## 5. Recomendaciones

Ordenadas de más a menos urgente:

| Prioridad | Qué hacer | Por qué |
|---|---|---|
| Alta | **Proteger la rama `main`** para que no se pueda integrar un cambio si SonarQube o Snyk fallan | Hoy el pipeline avisa, pero alguien con permisos podría saltárselo |
| Alta | **Actualizar Jest** cuando salga una versión que corrija `minimatch` | Eliminar los 18 avisos medios de las herramientas de prueba |
| Media | **Detectar contraseñas subidas por error** (por ejemplo, con Gitleaks o la protección de secretos de GitHub) | Ninguna de las herramientas actuales busca contraseñas o tokens en el código |
| Media | **Añadir cabeceras de seguridad** al servidor web (con la librería Helmet) | Le dicen al navegador cómo protegerse de ataques comunes, como la inyección de scripts |
| Media | **Restringir el tráfico de red** dentro del clúster (NetworkPolicy) | Que solo los usuarios y Prometheus puedan hablar con la app |
| Media | **Firmar las imágenes** y verificar la firma antes de desplegar | Asegurar que solo se despliega lo que construyó el pipeline |
| Media | **Fijar la versión exacta de la imagen base** y activar actualizaciones automáticas (Dependabot o Renovate) | La imagen base fue la mayor fuente de problemas en este análisis |
| Baja | **Probar imágenes "distroless"**, que no traen ni terminal ni instalador | Todavía menos cosas que un atacante podría aprovechar |
| Baja | **Restringir quién puede ver `/metrics`** | Las métricas dan pistas sobre cómo se usa la app |
| Baja | **Usar contraseñas fuertes y HTTPS en SonarQube y Jenkins** si salen del entorno local | En el laboratorio funcionan sin cifrar por simplicidad, pero eso no es aceptable en un entorno real |
