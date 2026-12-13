# Deploy en Oracle Cloud (gratis, 24/7)

La idea es dejar a Seraphine corriendo en una VM del plan Always Free de Oracle Cloud
(Ampere A1, ARM). El bot solo hace conexiones salientes hacia Discord y YouTube, asi que
no hace falta abrir puertos aparte de SSH.

## 1. Crear la cuenta

1. Entra a https://www.oracle.com/cloud/free/ y crea la cuenta Free Tier.
2. Oracle pide una tarjeta para verificar identidad. Los recursos marcados como
   "Always Free" no se cobran mientras no pases la cuenta a pago.
3. La **home region** no se puede cambiar despues. Elegi la mas cercana
   (por ejemplo Brazil East / Sao Paulo).

## 2. Crear la VM

En la consola: **Compute > Instances > Create instance**.

- **Image:** Canonical Ubuntu 24.04 (la variante aarch64 aparece al elegir el shape ARM).
- **Shape:** Ampere, `VM.Standard.A1.Flex`, con 2 OCPU y 12 GB de RAM.
  El plan gratis cubre hasta 4 OCPU y 24 GB en total.
- **Networking:** deja la VCN por defecto y que asigne IP publica.
- **SSH keys:** "Generate a key pair for me" y baja la clave privada (`.key`).

Si te dice "Out of capacity", proba con otro Availability Domain o reintenta mas tarde:
las Ampere gratis se agotan seguido.

## 3. Conectarse por SSH

Desde tu compu (en Windows sirve PowerShell):

```bash
ssh -i ruta/a/tu-clave.key ubuntu@IP_PUBLICA_DE_LA_VM
```

Si SSH se queja de permisos de la clave en Linux o Mac: `chmod 600 ruta/a/tu-clave.key`.

## 4. Correr el script de instalacion

Ya dentro de la VM:

```bash
curl -fsSL https://raw.githubusercontent.com/lautainfante/ds-bot/main/deploy/oracle-setup.sh -o oracle-setup.sh
sudo bash oracle-setup.sh
```

La primera vez instala Docker, clona el repo en `/opt/ds-bot/app`, crea el `.env` y se
frena pidiendo que lo completes.

## 5. Completar el .env

```bash
sudo nano /opt/ds-bot/app/.env
```

Lo unico obligatorio:

- `DISCORD_TOKEN`: Developer Portal > tu aplicacion > **Bot** > Reset Token.
- `DISCORD_CLIENT_ID`: Developer Portal > tu aplicacion > **General Information** > Application ID.

Opcionales: `DISCORD_OWNER_ID` (tu user id, para usar `/grant-premium`),
`SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`, `YT_DLP_PROXY`.

El token no se comparte con nadie ni se sube al repo: el `.env` esta en el `.gitignore`.

Guarda con Ctrl+O, Enter y Ctrl+X, y volve a correr:

```bash
sudo bash oracle-setup.sh
```

Esta vez construye la imagen (unos minutos la primera vez) y levanta el bot con
`restart: unless-stopped`, asi que vuelve solo si la VM se reinicia.

## 6. Comprobar que anda

```bash
cd /opt/ds-bot/app
sudo docker compose logs -f bot
```

Tiene que aparecer `Discord bot connected` y `Slash commands registered`. Si el bot ya
estaba invitado a tu servidor, lo vas a ver online. Si no, invitalo desde el Developer
Portal > **OAuth2 > URL Generator** con los scopes `bot` y `applications.commands`.

## YouTube

Desde IPs de datacenter (Oracle incluido) YouTube suele pedir "confirm you're not a bot".
Si `/play` con YouTube falla y en los logs aparece eso, hay dos salidas:

- Exportar cookies de YouTube en formato Netscape, guardarlas en
  `/opt/ds-bot/app/secrets/youtube-cookies.txt` y poner
  `YT_DLP_COOKIES_PATH=/opt/ds-bot/secrets/youtube-cookies.txt` en el `.env`.
- Configurar un proxy residencial en `YT_DLP_PROXY` (es pago).

Despues de cualquier cambio en el `.env`, recrea el contenedor para que lo tome: `sudo docker compose up -d`.

## Actualizar el bot

Cada vez que haya cambios en `main`, volve a correr `sudo bash oracle-setup.sh`:
baja el codigo nuevo y reconstruye la imagen.
