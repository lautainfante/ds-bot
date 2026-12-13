FROM node:22-bookworm-slim AS build

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src

RUN npm run build
RUN npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime

ENV YT_DLP_PATH=/usr/local/bin/yt-dlp
ENV YT_DLP_BGUTIL_SERVER_HOME=/opt/bgutil-ytdlp-pot-provider/server
ENV BGUTIL_VERSION=1.3.2

# La usa buildx para saber si estamos armando la imagen para amd64 o arm64
# (la VM gratis de Oracle es ARM). Con docker build comun queda vacia y se
# toma la arquitectura de la maquina.
ARG TARGETARCH

WORKDIR /app

# Tres piezas para que YouTube sirva audio desde una IP de datacenter:
#  - yt-dlp via pip (con extras "default": incluye el solver EJS).
#  - deno: runtime JS que yt-dlp usa para firmar las URLs (sin el -> 403).
#    El Node de la imagen figura como "unsupported" para yt-dlp.
#  - bgutil: plugin + generador de PO token (modo script, invocado por yt-dlp).
#    Sin PO token YouTube responde "Sign in to confirm you're not a bot".
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip git python3 python3-venv \
  && python3 -m venv /opt/yt-dlp-venv \
  && /opt/yt-dlp-venv/bin/pip install --no-cache-dir -U pip setuptools wheel \
  && /opt/yt-dlp-venv/bin/pip install --no-cache-dir -U "yt-dlp[default]" "bgutil-ytdlp-pot-provider==${BGUTIL_VERSION}" \
  && ln -sf /opt/yt-dlp-venv/bin/yt-dlp /usr/local/bin/yt-dlp \
  && ARCH="${TARGETARCH:-$(dpkg --print-architecture)}" \
  && case "$ARCH" in \
       amd64) DENO_ARCH=x86_64 ;; \
       arm64) DENO_ARCH=aarch64 ;; \
       *) echo "Arquitectura no soportada para deno: $ARCH" && exit 1 ;; \
     esac \
  && curl -fL "https://github.com/denoland/deno/releases/latest/download/deno-${DENO_ARCH}-unknown-linux-gnu.zip" -o /tmp/deno.zip \
  && unzip -q /tmp/deno.zip -d /usr/local/bin \
  && rm /tmp/deno.zip \
  && chmod +x /usr/local/bin/deno \
  && git clone --depth 1 --branch ${BGUTIL_VERSION} https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /opt/bgutil-ytdlp-pot-provider \
  && cd /opt/bgutil-ytdlp-pot-provider/server \
  && npm ci --include=dev \
  && npm exec tsc \
  && apt-get purge -y --auto-remove curl unzip git \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package*.json ./

CMD ["node", "dist/index.js"]
