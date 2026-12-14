# ──────────────────────────────────────────────────────────────────────────
# Evolith Agent Runtime API — monorepo Docker build.
#
# BUILD CONTEXT: the repository ROOT (not this folder), because the service
# depends on the in-repo workspace packages `@beyondnet/evolith-agent-runtime` and
# `@beyondnet/evolith-core-domain`, which are not published to npm. The image builds them
# from source. In Coolify set:
#   Dockerfile location = src/apps/agent-runtime-api/Dockerfile
#   Build context / base directory = /  (repository root)
# ──────────────────────────────────────────────────────────────────────────
FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS builder

WORKDIR /repo

# Install the full workspace graph (npm needs every workspace package.json that
# the lockfile references). .dockerignore keeps node_modules/dist out of context.
COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
# Workspace packages/apps/sdk/rulesets live under src/; .harness is at the root.
COPY src ./src
COPY .harness ./.harness

# ── OPA binary for THIS platform ────────────────────────────────────────────
# Every binary committed under .harness/bin is Mach-O arm64 — a developer's macOS
# host. Copying that tree into a Linux image ships something the container cannot
# execute, and OpaCliPolicyValidationAdapter fails CLOSED on it
# (`opa.execution_error`, severity error). The effect is the opposite of the one
# the file comment below promises: every capability carrying `requiresPolicy:
# true` would be DENIED rather than governed. So fetch the platform's own binary
# and overwrite the default path the adapter resolves,
# `<AGENT_RUNTIME_WORKSPACE_ROOT>/.harness/bin/opa`.
#
# The version is IMPORTED from `.harness/scripts/opa-runtime.mjs`, never spelled
# again here: that module is the single owner of the pin (GT-591), and
# `53-validate-opa-pin.mjs` reds the build on any second spelling — a Dockerfile
# comment included.
#
# `_static` is not optional: this is Alpine/musl, and the non-static Linux asset
# links against glibc.
#
# `curl -fsSL`, y no `wget`: la URL de descarga REDIRIGE a otro host, y el wget de
# BusyBox que trae Alpine sale con codigo 0 sin escribir el fichero. El `set -eu` no
# lo cazaba —no habia error que cazar— y el fallo aparecia tres ordenes despues, en
# un `mv` que no encontraba nada. `-f` convierte un HTTP de error en salida no nula,
# `-L` sigue la redireccion, y el `test -s` asegura que lo descargado no esta vacio.
ARG TARGETARCH
# `mkdir -p .harness/bin` NO es defensivo: en CI ese directorio NO EXISTE.
# `.gitignore:47` ignora `.harness/bin/` —son ~400 MB de binarios OPA— asi que git no
# rastrea un solo fichero ahi. En una maquina de desarrollo el directorio existe con
# los binarios que uno descargo; en un checkout limpio no existe en absoluto.
#
# Ese es el fallo entero, y lo enmascaraban dos cosas: BusyBox `mv` nombra el ORIGEN
# cuando falta el DESTINO (`can't rename '/tmp/opa'`, que se lee como si la descarga
# hubiera fallado), y una build local pasa porque usa ficheros que solo existen en el
# disco de quien la lanza.
#
# La cadena va con `&&` y no con `set -eu` y `;` porque aquella version no abortaba en
# el comando que fallaba: el error aparecia tres ordenes despues y sin nombrar la causa.
RUN set -x \
 && apk add --no-cache curl \
 && OPA_VERSION="$(node --input-type=module -e "import { OPA_VERSION } from 'file:///repo/.harness/scripts/opa-runtime.mjs'; process.stdout.write(OPA_VERSION);")" \
 && echo "OPA pin resuelto: '${OPA_VERSION}'" \
 && test -n "${OPA_VERSION}" \
 && OPA_URL="https://openpolicyagent.org/downloads/v${OPA_VERSION}/opa_linux_${TARGETARCH:-amd64}_static" \
 && echo "Descargando ${OPA_URL}" \
 && curl -fsS --retry 3 --retry-connrefused -L -o /tmp/opa "${OPA_URL}" \
 && ls -l /tmp/opa \
 && test -s /tmp/opa \
 && chmod 0755 /tmp/opa \
 && mkdir -p .harness/bin \
 && mv /tmp/opa .harness/bin/opa \
 && .harness/bin/opa version \
 && .harness/bin/opa version | grep -q "Version: ${OPA_VERSION}"

RUN npm ci --legacy-peer-deps

# Build the app and its project references (agent-runtime -> core-domain).
RUN npm run build:policy && \
    npx tsc -b tsconfig.json

# `tsc -b` is incremental and exits 0 when a `.tsbuildinfo` claims the output is
# current — emitting nothing. That shipped a core-api image with no
# `dist/main.js`, found only at runtime as CrashLoopBackOff. `.dockerignore` now
# keeps that state out of the context; this asserts the outcome regardless of
# cause, so a missing entrypoint fails the BUILD instead of a cluster.
RUN test -f src/apps/agent-runtime-api/dist/main.js || { \
      echo "FATAL: tsc -b exited 0 but src/apps/agent-runtime-api/dist/main.js was not emitted."; \
      echo "       Check that .dockerignore still excludes **/*.tsbuildinfo."; \
      exit 1; }


# GT-692 — the runner receives the tree the BUILD needed, compiler included. Pruned
# here because the runner has no npm context: it gets `node_modules` by COPY, and
# `--omit=dev` walks the whole workspace so the non-hoisted trees are pruned with it.
# Build artifacts are already emitted, so removing the compiler cannot affect them.
RUN npm prune --omit=dev --legacy-peer-deps

# ── Runner ──────────────────────────────────────────────────────────────────
FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS runner

LABEL org.opencontainers.image.title="Evolith Agent Runtime API"
LABEL org.opencontainers.image.source="https://github.com/beyondnetcode/evolith_arch"

RUN apk add --no-cache curl

WORKDIR /repo

# Workspace symlinks in node_modules/@beyondnet/evolith-* point at packages/*, so we ship
# the compiled dist + package.json of each needed workspace plus the hoisted
# third-party modules.
# GT-692 — the user is created BEFORE the copies so `COPY --chown` can name it. A
# recursive `chown -R` at the end rewrites every file into a NEW layer: measured on
# `core-api`, that single RUN was 586 MB, a byte-for-byte duplicate of everything
# above it.
RUN addgroup -g 1001 -S evolith && \
    adduser -S evolith -u 1001 -G evolith

COPY --from=builder --chown=evolith:evolith /repo/node_modules ./node_modules
COPY --from=builder --chown=evolith:evolith /repo/package.json ./package.json
COPY --from=builder --chown=evolith:evolith /repo/src/packages/core-domain/dist ./src/packages/core-domain/dist
COPY --from=builder --chown=evolith:evolith /repo/src/packages/core-domain/package.json ./src/packages/core-domain/package.json
COPY --from=builder --chown=evolith:evolith /repo/src/packages/agent-runtime/dist ./src/packages/agent-runtime/dist
COPY --from=builder --chown=evolith:evolith /repo/src/packages/agent-runtime/package.json ./src/packages/agent-runtime/package.json
COPY --from=builder --chown=evolith:evolith /repo/src/apps/agent-runtime-api/dist ./src/apps/agent-runtime-api/dist
COPY --from=builder --chown=evolith:evolith /repo/src/apps/agent-runtime-api/package.json ./src/apps/agent-runtime-api/package.json

# The corpus the real .harness / OPA adapters run against. Copied from the builder
# stage, which is the only place the OPA binary exists: `.harness/bin/` is gitignored
# (~400 MB of platform binaries), so a clean checkout has no such directory and the
# build step above creates it and fetches the binary for THIS platform. Copying
# `.harness` straight from the build context would ship no `bin/` at all on CI, and
# whatever the developer happened to have locally everywhere else.
COPY --from=builder --chown=evolith:evolith /repo/.harness ./corpus/.harness
COPY --from=builder --chown=evolith:evolith /repo/src/rulesets ./corpus/rulesets

USER evolith

ENV NODE_ENV=production
ENV PORT=3000
ENV AGENT_RUNTIME_WORKSPACE_ROOT=/repo/corpus

WORKDIR /repo/src/apps/agent-runtime-api

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD curl -f http://localhost:3000/health || exit 1

CMD ["node", "dist/main"]
