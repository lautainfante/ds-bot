import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnYtDlpStream } from "./yt-dlp-stream";

const TOTAL_BYTES = 300 * 1024;

function buildSlowWriterScript(totalBytes: number): string {
  return `
    const chunk = Buffer.alloc(64 * 1024, 1);
    let written = 0;
    function write() {
      while (written < ${totalBytes}) {
        const size = Math.min(chunk.length, ${totalBytes} - written);
        written += size;
        if (!process.stdout.write(chunk.subarray(0, size))) {
          process.stdout.once("drain", write);
          return;
        }
      }
    }
    write();
  `;
}

test("entrega todos los bytes aunque el consumidor lea lento", async () => {
  const stream = await spawnYtDlpStream(process.execPath, [
    "-e",
    buildSlowWriterScript(TOTAL_BYTES)
  ]);

  let received = 0;

  await new Promise<void>((resolve, reject) => {
    stream.on("data", (chunk: Buffer) => {
      received += chunk.length;
      stream.pause();
      setTimeout(() => stream.resume(), 2);
    });
    stream.on("end", resolve);
    stream.on("error", reject);
  });

  assert.equal(received, TOTAL_BYTES);
});

test("propaga un exit code distinto de cero como error del stream", async () => {
  const stream = await spawnYtDlpStream(process.execPath, [
    "-e",
    "process.stdout.write('partial'); process.stderr.write('boom'); process.exitCode = 3;"
  ]);

  await assert.rejects(
    new Promise<void>((resolve, reject) => {
      stream.on("data", () => {});
      stream.on("end", resolve);
      stream.on("error", reject);
    }),
    /exit code 3/
  );
});
