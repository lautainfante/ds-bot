import { AppEnv } from "../../config/env";
import {
  MusicSourceResolver,
  ResolvedTrackCollection
} from "../../application/ports/services/music-source-resolver";
import { UserFacingError } from "../../domain/errors/user-facing-error";
import { Logger } from "../../shared/logger";
import { detectInputSource } from "./source-input";
import { SpotifySourceResolver } from "./spotify-source-resolver";
import { YouTubeSourceResolver } from "./youtube-source-resolver";

class CompositeSourceResolver implements MusicSourceResolver {
  constructor(
    private readonly youtubeResolver: MusicSourceResolver,
    private readonly spotifyResolver?: MusicSourceResolver
  ) {}

  async resolve(input: string, requestedBy: string): Promise<ResolvedTrackCollection> {
    if (detectInputSource(input) === "spotify") {
      if (!this.spotifyResolver) {
        throw new UserFacingError(
          "Spotify no esta configurado en este bot. Falta SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET."
        );
      }

      return await this.spotifyResolver.resolve(input, requestedBy);
    }

    return await this.youtubeResolver.resolve(input, requestedBy);
  }
}

export function createMusicSourceResolver(env: AppEnv, logger: Logger): MusicSourceResolver {
  const spotifyResolver = env.spotifyClientId && env.spotifyClientSecret
    ? new SpotifySourceResolver(env.spotifyClientId, env.spotifyClientSecret, logger)
    : undefined;

  return new CompositeSourceResolver(new YouTubeSourceResolver(), spotifyResolver);
}
