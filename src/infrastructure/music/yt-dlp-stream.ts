import { access, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, execSync } from "node:child_process";
import { PassThrough } from "node:stream";

const DEFAULT_WINDOWS_BINARY = path.resolve(process.cwd(), "tools", "yt-dlp.exe");
const DEFAULT_LINUX_BINARY = "/usr/local/bin/yt-dlp";
const AUDIO_FORMAT_SELECTORS = [
  "bestaudio[acodec!=none]/bestaudio*/ba",
  "140/251/250/249",
  "best"
];
let cookiesPathPromise: Promise<string | undefined> | undefined;

export async function createYtDlpStream(videoUrl: string): Promise<NodeJS.ReadableStream> {
  const executable = await resolveYtDlpPath();
  let lastError: Error | undefined;

  for (const formatSelector of AUDIO_FORMAT_SELECTORS) {
    try {
      const args = await createBaseArgs([
        "--no-playlist",
        "--quiet",
        "--no-warnings",
        ...(await buildExtractorArgs()),
        // Forzar descarga en chunks via Range requests. Es la forma estandar de
        // evitar que YouTube nos throttlee la conexion despues de los primeros
        // MB y termine cortando el audio a la mitad.
        "--http-chunk-size",
        "1048576",
        // Reintentos agresivos a nivel HTTP y a nivel fragmento por si algun
        // chunk falla momentaneamente.
        "--retries",
        "infinite",
        "--fragment-retries",
        "infinite",
        "--retry-sleep",
        "http:exp=1:20",
        "--socket-timeout",
        "30",
        "--no-part",
        "-f",
        formatSelector,
        "-o",
        "-",
        normalizeYouTubeUrl(videoUrl)
      ]);

      return await spawnYtDlpStream(executable, args);
    } catch (error) {
      lastError = wrapSelectorError(formatSelector, error);
    }
  }

  throw lastError ?? new Error("yt-dlp no pudo abrir el stream.");
}

async function resolveYtDlpPath(): Promise<string> {
  const configuredPath = process.env.YT_DLP_PATH?.trim();

  if (configuredPath) {
    return configuredPath;
  }

  if (process.platform !== "win32") {
    try {
      const whichPath = execSync("which yt-dlp", { encoding: "utf8" }).trim();
      if (whichPath) {
        return whichPath;
      }
    } catch {
      // not in PATH, fall through to static candidates
    }
  }

  const candidates = process.platform === "win32"
    ? [DEFAULT_WINDOWS_BINARY]
    : [DEFAULT_LINUX_BINARY, DEFAULT_WINDOWS_BINARY];

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }

  throw new Error(
    "No encontre yt-dlp. Configura YT_DLP_PATH o instala el binario en /usr/local/bin/yt-dlp."
  );
}

const DEFAULT_BGUTIL_SERVER_HOME = "/opt/bgutil-ytdlp-pot-provider/server";
let bgutilServerHomePromise: Promise<string | undefined> | undefined;

// Desde IPs de datacenter (Railway) YouTube exige un PO token para servir el
// audio; sin el aparece "Sign in to confirm you're not a bot" o 403 de forma
// intermitente segun la reputacion de la IP. El plugin bgutil genera ese token
// (modo script: yt-dlp invoca el generador via deno/node y lo cachea).
//
// Clientes: `mweb` es el recomendado junto al proveedor de PO token;
// `web_embedded` no necesita token y queda de respaldo (solo sirve para videos
// embebibles). Si un cliente falla yt-dlp usa los formatos del otro.
async function buildExtractorArgs(): Promise<string[]> {
  const extractorArgs = ["youtube:player_client=mweb,web_embedded"];
  const bgutilServerHome = await resolveBgutilServerHome();

  if (bgutilServerHome) {
    extractorArgs.push(`youtubepot-bgutilscript:server_home=${bgutilServerHome}`);
  }

  return extractorArgs.flatMap((extractorArg) => ["--extractor-args", extractorArg]);
}

async function resolveBgutilServerHome(): Promise<string | undefined> {
  if (!bgutilServerHomePromise) {
    bgutilServerHomePromise = (async () => {
      const configured = process.env.YT_DLP_BGUTIL_SERVER_HOME?.trim();

      if (configured) {
        return configured;
      }

      try {
        await access(DEFAULT_BGUTIL_SERVER_HOME);
        return DEFAULT_BGUTIL_SERVER_HOME;
      } catch {
        return undefined;
      }
    })();
  }

  return await bgutilServerHomePromise;
}

async function createBaseArgs(args: string[]): Promise<string[]> {
  const cookiesPath = await resolveYtDlpCookiesPath();
  const proxyArgs = resolveProxyArgs();
  const baseArgs = [...proxyArgs, ...args];

  if (!cookiesPath) {
    return baseArgs;
  }

  return ["--cookies", cookiesPath, ...baseArgs];
}

// Ruteamos las requests de YouTube por un proxy residencial cuando esta
// configurado. Es el fix durable al "Sign in to confirm you're not a bot":
// las IPs de datacenter (Railway, VPS comunes) estan flageadas por YouTube y
// ni las cookies ni el PO token alcanzan; un proxy residencial las evita.
function resolveProxyArgs(): string[] {
  const proxy =
    process.env.YT_DLP_PROXY?.trim() ||
    process.env.HTTPS_PROXY?.trim() ||
    process.env.HTTP_PROXY?.trim();

  return proxy ? ["--proxy", proxy] : [];
}

async function resolveYtDlpCookiesPath(): Promise<string | undefined> {
  if (!cookiesPathPromise) {
    cookiesPathPromise = createCookiesPath();
  }

  return await cookiesPathPromise;
}

async function createCookiesPath(): Promise<string | undefined> {
  const configuredPath = process.env.YT_DLP_COOKIES_PATH?.trim();

  if (configuredPath) {
    return configuredPath;
  }

  const base64Cookies = process.env.YT_DLP_COOKIES_BASE64?.trim();

  if (!base64Cookies) {
    return undefined;
  }

  const cookiesPath = path.join(os.tmpdir(), "yt-dlp-cookies.txt");

  try {
    const contents = decodeCookiesEnvValue(base64Cookies);

    if (!contents) {
      throw new Error("YT_DLP_COOKIES_BASE64 esta vacio despues de procesarlo.");
    }

    await writeFile(cookiesPath, `${contents}\n`, "utf8");
    return cookiesPath;
  } catch (error) {
    throw new Error(
      `No pude preparar las cookies de yt-dlp: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function normalizeYouTubeUrl(url: string): string {
  if (url.includes("music.youtube.com")) {
    return url.replace("music.youtube.com", "www.youtube.com");
  }

  return url;
}

function formatStderr(stderrChunks: string[]): string {
  const stderr = stderrChunks.join("").trim();
  return stderr.length > 0 ? `: ${stderr}` : "";
}

function decodeCookiesEnvValue(value: string): string {
  const trimmed = value.trim();

  if (looksLikeNetscapeCookies(trimmed)) {
    return trimmed;
  }

  const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();

  if (looksLikeNetscapeCookies(decoded)) {
    return decoded;
  }

  throw new Error(
    "El valor de YT_DLP_COOKIES_BASE64 no es un cookies.txt Netscape valido ni un base64 de ese archivo."
  );
}

function looksLikeNetscapeCookies(value: string): boolean {
  return value.startsWith("# Netscape HTTP Cookie File");
}

function wrapSelectorError(formatSelector: string, error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`[format=${formatSelector}] ${message}`);
}

export async function spawnYtDlpStream(
  executable: string,
  args: string[]
): Promise<NodeJS.ReadableStream> {
  return await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
    const child = spawn(executable, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    const output = new PassThrough();

    const stderrChunks: string[] = [];
    let settled = false;

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (stderrChunks.join("").length < 4000) {
        stderrChunks.push(chunk);
      }
    });

    child.once("error", (error) => {
      if (settled) {
        return;
      }

      settled = true;
      reject(error);
    });

    child.once("spawn", () => {
      if (settled) {
        return;
      }

      // `end: false`: el cierre del output lo decide el handler de "close" del
      // proceso segun su exit code. Si dejamos que el pipe termine el stream,
      // una salida con error de yt-dlp igual se veria como un fin de cancion
      // limpio y el track se cortaria en silencio.
      child.stdout.pipe(output, { end: false });
      settled = true;
      resolve(output);
    });

    // "close" (y no "exit") garantiza que stdout ya se vacio por completo.
    // Cerrar el output en "exit" truncaba los ultimos bytes del audio que
    // seguian en transito por el pipe.
    child.once("close", (code) => {
      if (!settled) {
        settled = true;
        reject(
          new Error(
            `yt-dlp failed with exit code ${code ?? "unknown"}${formatStderr(stderrChunks)}`
          )
        );
        return;
      }

      // "close" llega despues de que stdout se vacio por completo, asi que
      // aca ya podemos cerrar el output sin truncar nada. Como el pipe usa
      // `end: false`, el cierre es responsabilidad nuestra.
      if (code === 0 || code === null) {
        output.end();
        return;
      }

      output.destroy(
        new Error(`yt-dlp failed with exit code ${code}${formatStderr(stderrChunks)}`)
      );
    });

    output.once("close", () => {
      if (!child.killed) {
        child.kill();
      }
    });
  });
}
