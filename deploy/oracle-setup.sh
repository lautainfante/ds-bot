#!/usr/bin/env bash
# Instala y levanta el bot en una VM Ubuntu (pensado para la Ampere A1 gratis
# de Oracle Cloud, pero anda igual en x86).
#
# Uso:
#   sudo bash oracle-setup.sh
#
# Se puede correr las veces que haga falta: la primera vez instala Docker,
# clona el repo y crea el .env; las siguientes actualiza el codigo y vuelve a
# levantar el contenedor.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/lautainfante/ds-bot.git}"
BRANCH="${BRANCH:-main}"
APP_DIR="${APP_DIR:-/opt/ds-bot/app}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Correlo con sudo: sudo bash $0"
  exit 1
fi

log() {
  echo
  echo "==> $*"
}

install_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    log "Docker ya esta instalado ($(docker --version))"
    return
  fi

  log "Instalando Docker desde el repo oficial"
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg git
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc

  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list

  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker

  # Para poder usar docker sin sudo con el usuario por defecto de la VM.
  if id ubuntu >/dev/null 2>&1; then
    usermod -aG docker ubuntu
  fi
}

sync_repo() {
  if ! command -v git >/dev/null 2>&1; then
    apt-get update -y
    apt-get install -y git
  fi

  if [ -d "$APP_DIR/.git" ]; then
    log "Actualizando el codigo en $APP_DIR"
    git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
    git -C "$APP_DIR" checkout -B "$BRANCH" "origin/$BRANCH"
  else
    log "Clonando $REPO_URL ($BRANCH) en $APP_DIR"
    mkdir -p "$(dirname "$APP_DIR")"
    git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
  fi

  mkdir -p "$APP_DIR/secrets"
}

prepare_env() {
  local env_file="$APP_DIR/.env"

  if [ ! -f "$env_file" ]; then
    log "Creando $env_file a partir de .env.example"
    cp "$APP_DIR/.env.example" "$env_file"

    # Los valores de ejemplo de estas variables rompen el arranque (un guild id
    # inventado hace fallar el registro de comandos, una ruta de cookies que no
    # existe hace fallar yt-dlp), asi que las dejamos vacias.
    sed -i \
      -e 's#^DISCORD_GUILD_ID=.*#DISCORD_GUILD_ID=#' \
      -e 's#^DISCORD_OWNER_ID=.*#DISCORD_OWNER_ID=#' \
      -e 's#^PREMIUM_PORTAL_URL=.*#PREMIUM_PORTAL_URL=#' \
      -e 's#^YT_DLP_COOKIES_PATH=.*#YT_DLP_COOKIES_PATH=#' \
      "$env_file"
    chmod 600 "$env_file"
  fi

  if grep -qE '^DISCORD_TOKEN=(your-bot-token)?$' "$env_file" \
    || grep -qE '^DISCORD_CLIENT_ID=(your-application-id)?$' "$env_file"; then
    echo
    echo "Falta completar el .env."
    echo "  1. Abrilo con:  sudo nano $env_file"
    echo "  2. Pone tu DISCORD_TOKEN y tu DISCORD_CLIENT_ID (el resto es opcional)."
    echo "  3. Guarda (Ctrl+O, Enter, Ctrl+X) y volve a correr: sudo bash $0"
    exit 0
  fi
}

start_bot() {
  log "Construyendo la imagen y levantando el bot (la primera vez tarda unos minutos)"
  cd "$APP_DIR"
  docker compose up -d --build

  log "Listo. Ultimas lineas del log:"
  sleep 10
  docker compose logs --tail 30 bot || true

  echo
  echo "Para seguir los logs:  cd $APP_DIR && sudo docker compose logs -f bot"
}

install_docker
sync_repo
prepare_env
start_bot
