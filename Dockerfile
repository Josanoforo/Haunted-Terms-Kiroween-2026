# Build context: the repository root.
#   docker build -t haunted-terms-k15 .
# Dockerfile.dockerignore (next to this file) admits only the inputs named below.

# ── Stage 1: build the reader from source (Node 24, exact lockfile) ──────────
FROM node:24-bookworm-slim AS reader-build
WORKDIR /build
ENV CI=true
COPY package.json package-lock.json ./
# Lifecycle scripts stay disabled, as for local installs.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY index.html vite.config.ts tsconfig.json ./
COPY public/ public/
COPY src/ src/
# Every asset URL is rooted at /reader/ so the reader never shares a path with the landing snapshot.
# No VITE_* variable is set: the build carries no endpoint. The gateway writes the page configuration.
RUN npx vite build --base=/reader/ --outDir dist --emptyOutDir

# ── Stage 2: runtime ────────────────────────────────────────────────────────
FROM node:24-bookworm-slim
WORKDIR /app
COPY backend/*.mjs backend/
COPY backend/procedures/ backend/procedures/
COPY --from=reader-build /build/dist/ reader/
COPY landing/ site/dist/
# Deploy-time font sharing. These five landing fonts are byte-identical to the reader fonts the reader CSS names,
# so the deployed landing CSS points at the reader URLs and a landing -> reader visit fetches each font once.
# `cmp` fails the build if a pair ever differs. The standalone site/dist keeps its own relative assets/ paths.
RUN set -e; cd /app; \
    for pair in IBMPlexSans-400-latin IBMPlexMono-500-latin CormorantSC-600-latin CormorantGaramond-600-latin CormorantGaramond-500italic-latin; do \
      cmp "site/dist/assets/$pair.woff2" "reader/fonts/$pair.woff2"; \
      grep -q "url('assets/$pair.woff2')" site/dist/style.css; \
      sed -i "s#url('assets/$pair.woff2')#url('/reader/fonts/$pair.woff2')#g" site/dist/style.css; \
    done; \
    ! grep -q "url('assets/[^']*[.]woff2')" site/dist/style.css
COPY service/gateway.mjs service/preflight.mjs service/start.sh ./
ENV HT_ENV_FILE=none HT_BACKEND_HOST=127.0.0.1 HT_BACKEND_PORT=8787 HT_LEDGER_PATH=/data/spend-ledger.json HT_RAW_DIR=/data/raw PORT=8080
RUN ln -s /data/review-data backend/review-data
EXPOSE 8080
CMD ["sh","start.sh"]
