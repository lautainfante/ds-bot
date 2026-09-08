export type SpotifyEntityType = "track" | "album" | "playlist";

export interface SpotifyEntity {
  type: SpotifyEntityType;
  id: string;
}

const SPOTIFY_ID_PATTERN = /^[A-Za-z0-9]{22}$/;

// Soporta open.spotify.com/track/<id>, con prefijo regional opcional
// (open.spotify.com/intl-es/track/<id>) y query strings (?si=...).
export function extractSpotifyEntity(input: string): SpotifyEntity | null {
  let url: URL;

  try {
    url = new URL(input);
  } catch {
    return null;
  }

  if (!url.hostname.toLowerCase().endsWith("spotify.com")) {
    return null;
  }

  const segments = url.pathname.split("/").filter(Boolean);
  const offset = segments[0]?.startsWith("intl-") ? 1 : 0;
  const type = segments[offset];
  const id = segments[offset + 1];

  if (
    (type === "track" || type === "album" || type === "playlist") &&
    id &&
    SPOTIFY_ID_PATTERN.test(id)
  ) {
    return { type, id };
  }

  return null;
}
