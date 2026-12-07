# --- Etapa 1: dependencias de producción ---
FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# --- Etapa 2: imagen final mínima ---
FROM node:22-alpine
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    PORT=3000 \
    APP_VERSION=${APP_VERSION}
WORKDIR /app

# La app se ejecuta con "node", no con npm. Se eliminan npm, npx y corepack de la
# imagen base porque arrastran dependencias con CVEs (tar, cross-spawn, glob...)
# que Trivy reporta como CRITICAL/HIGH aunque la app nunca las use.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public

# Ejecutar como usuario sin privilegios (buena práctica de seguridad)
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["node", "src/server.js"]
