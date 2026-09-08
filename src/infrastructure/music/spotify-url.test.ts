import assert from "node:assert/strict";
import test from "node:test";
import { extractSpotifyEntity } from "./spotify-url";

test("extrae track, album y playlist de URLs de open.spotify.com", () => {
  assert.deepEqual(
    extractSpotifyEntity("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT"),
    { type: "track", id: "4cOdK2wGLETKBW3PvgPWqT" }
  );
  assert.deepEqual(
    extractSpotifyEntity("https://open.spotify.com/album/6dVIqQ8qmQ5GBnJ9shOYGE?si=abc"),
    { type: "album", id: "6dVIqQ8qmQ5GBnJ9shOYGE" }
  );
  assert.deepEqual(
    extractSpotifyEntity("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"),
    { type: "playlist", id: "37i9dQZF1DXcBWIGoYBM5M" }
  );
});

test("soporta el prefijo regional intl-xx", () => {
  assert.deepEqual(
    extractSpotifyEntity("https://open.spotify.com/intl-es/track/4cOdK2wGLETKBW3PvgPWqT"),
    { type: "track", id: "4cOdK2wGLETKBW3PvgPWqT" }
  );
});

test("rechaza URLs que no son de spotify o sin entidad valida", () => {
  assert.equal(extractSpotifyEntity("https://www.youtube.com/watch?v=abc"), null);
  assert.equal(extractSpotifyEntity("https://open.spotify.com/artist/0TnOYISbd1XYRBk9myaseg"), null);
  assert.equal(extractSpotifyEntity("https://open.spotify.com/track/no-es-un-id"), null);
  assert.equal(extractSpotifyEntity("texto de busqueda"), null);
});
