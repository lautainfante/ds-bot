import crypto from "node:crypto";
import { SpotifyApi } from "@spotify/web-api-ts-sdk";
import {
  MusicSourceResolver,
  ResolvedTrackCollection
} from "../../application/ports/services/music-source-resolver";
import { Track } from "../../domain/entities/track";
import { UserFacingError } from "../../domain/errors/user-facing-error";
import { Logger } from "../../shared/logger";
import { extractSpotifyEntity, SpotifyEntity } from "./spotify-url";
import { searchYouTubeVideo } from "./youtube-innertube";

// Spotify no permite streamear audio via API: resolvemos la metadata con la
// Web API (client credentials) y reproducimos cada tema buscandolo en YouTube.
const MAX_COLLECTION_TRACKS = 100;
const YOUTUBE_SEARCH_CONCURRENCY = 4;
const PAGE_SIZE = 50;

interface SpotifyTrackSummary {
  title: string;
  artists: string[];
  spotifyUrl: string;
  durationMs: number;
  thumbnailUrl?: string;
}

export class SpotifySourceResolver implements MusicSourceResolver {
  private readonly api: SpotifyApi;

  constructor(
    clientId: string,
    clientSecret: string,
    private readonly logger: Logger
  ) {
    this.api = SpotifyApi.withClientCredentials(clientId, clientSecret);
  }

  async resolve(input: string, requestedBy: string): Promise<ResolvedTrackCollection> {
    const entity = extractSpotifyEntity(input);

    if (!entity) {
      throw new UserFacingError(
        "No reconozco ese link de Spotify. Soporto tracks, albums y playlists (open.spotify.com/...)."
      );
    }

    const { title: playlistTitle, tracks: summaries } = await this.fetchSummaries(entity);

    if (summaries.length === 0) {
      throw new UserFacingError("Ese contenido de Spotify no tiene temas reproducibles.");
    }

    const tracks = await this.mapToYouTubeTracks(summaries, requestedBy);

    if (tracks.length === 0) {
      throw new UserFacingError(
        "No encontre ninguno de esos temas en YouTube. Proba con otro link."
      );
    }

    return entity.type === "track" ? { tracks } : { playlistTitle, tracks };
  }

  private async fetchSummaries(
    entity: SpotifyEntity
  ): Promise<{ title?: string; tracks: SpotifyTrackSummary[] }> {
    try {
      switch (entity.type) {
        case "track": {
          const track = await this.api.tracks.get(entity.id);
          return { tracks: [mapApiTrack(track)] };
        }
        case "album": {
          const album = await this.api.albums.get(entity.id);
          const summaries: SpotifyTrackSummary[] = [];
          let page = album.tracks;

          while (summaries.length < MAX_COLLECTION_TRACKS) {
            for (const item of page.items) {
              summaries.push({
                ...mapApiTrack(item),
                thumbnailUrl: album.images?.[0]?.url
              });
            }

            if (!page.next || summaries.length >= MAX_COLLECTION_TRACKS) {
              break;
            }

            page = await this.api.albums.tracks(entity.id, undefined, PAGE_SIZE, summaries.length);
          }

          return { title: album.name, tracks: summaries.slice(0, MAX_COLLECTION_TRACKS) };
        }
        case "playlist": {
          const playlist = await this.api.playlists.getPlaylist(entity.id);
          const summaries: SpotifyTrackSummary[] = [];
          let offset = 0;

          // El objeto playlist ya no trae los tracks embebidos para apps en
          // modo desarrollo; siempre paginamos por el endpoint de items.
          while (summaries.length < MAX_COLLECTION_TRACKS) {
            const page = await this.api.playlists.getPlaylistItems(
              entity.id,
              undefined,
              undefined,
              PAGE_SIZE,
              offset
            );
            const items = page?.items ?? [];

            for (const item of items) {
              // Los items pueden ser episodios de podcast o tracks locales; solo
              // los tracks reales traen artistas y un id de Spotify.
              const track = item?.track as { type?: string; is_local?: boolean } | null;

              if (track && track.type === "track" && !track.is_local) {
                summaries.push(mapApiTrack(item.track));
              }
            }

            offset += items.length;

            if (!page?.next || items.length === 0) {
              break;
            }
          }

          return { title: playlist.name, tracks: summaries.slice(0, MAX_COLLECTION_TRACKS) };
        }
      }
    } catch (error) {
      if (error instanceof UserFacingError) {
        throw error;
      }

      // Desde 2025 Spotify bloquea el listado de playlists para apps sin
      // "extended quota mode": 404 en playlists editoriales, 403 en las de
      // usuarios. Los tracks y albums siguen funcionando.
      if (entity.type === "playlist" && isAccessRestrictedError(error)) {
        throw new UserFacingError(
          "Spotify no permite leer playlists con el acceso actual de la app (restriccion de Spotify, no del bot). Proba con el link de un track o un album, o pasa la playlist a YouTube."
        );
      }

      this.logger.error("Spotify metadata fetch failed", {
        entity,
        error: error instanceof Error ? error.message : String(error)
      });

      throw new UserFacingError(
        "No pude leer ese contenido de Spotify. Verifica que el link sea publico y volve a intentar."
      );
    }
  }

  private async mapToYouTubeTracks(
    summaries: SpotifyTrackSummary[],
    requestedBy: string
  ): Promise<Track[]> {
    const results: (Track | undefined)[] = new Array(summaries.length);
    let nextIndex = 0;

    const workers = Array.from(
      { length: Math.min(YOUTUBE_SEARCH_CONCURRENCY, summaries.length) },
      async () => {
        while (nextIndex < summaries.length) {
          const index = nextIndex;
          nextIndex += 1;
          results[index] = await this.searchOnYouTube(summaries[index], requestedBy);
        }
      }
    );

    await Promise.all(workers);

    return results.filter((track): track is Track => Boolean(track));
  }

  private async searchOnYouTube(
    summary: SpotifyTrackSummary,
    requestedBy: string
  ): Promise<Track | undefined> {
    const query = `${summary.artists.join(" ")} - ${summary.title}`.trim();

    try {
      const video = await searchYouTubeVideo(query);

      return {
        id: crypto.randomUUID(),
        title: `${summary.artists[0] ?? ""} - ${summary.title}`.replace(/^ - /, ""),
        url: summary.spotifyUrl,
        audioUrl: video.url,
        source: "spotify",
        // La duracion tiene que ser la del video que realmente suena: la
        // politica de retries compara contra el tiempo reproducido.
        durationMs: video.durationMs > 0 ? video.durationMs : summary.durationMs,
        thumbnailUrl: summary.thumbnailUrl ?? video.thumbnailUrl,
        requestedBy
      };
    } catch (error) {
      this.logger.warn("No YouTube match for Spotify track", {
        query,
        error: error instanceof Error ? error.message : String(error)
      });
      return undefined;
    }
  }
}

function isAccessRestrictedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /403|404|Forbidden|Resource not found|Bad OAuth request/i.test(message);
}

function mapApiTrack(track: any): SpotifyTrackSummary {
  return {
    title: String(track?.name ?? ""),
    artists: toArray(track?.artists)
      .map((artist: any) => String(artist?.name ?? "").trim())
      .filter(Boolean),
    spotifyUrl:
      track?.external_urls?.spotify ?? `https://open.spotify.com/track/${track?.id ?? ""}`,
    durationMs: Number(track?.duration_ms ?? 0),
    thumbnailUrl: track?.album?.images?.[0]?.url
  };
}

function toArray<T>(value: T[] | undefined | null): T[] {
  return Array.isArray(value) ? value : [];
}
