import { SlashCommandBuilder } from "discord.js";
import { SlashCommand } from "../command";
import { CommandContext } from "../command-context";
import { resolveGuildLanguage } from "../i18n";
import { createBotEmbed } from "../ui";

export function createSourcesCommand(context: CommandContext): SlashCommand {
  return {
    data: new SlashCommandBuilder()
      .setName("sources")
      .setDescription("Muestra el estado de integracion por proveedor."),
    async execute(interaction) {
      const language = await resolveGuildLanguage(context, interaction.guild?.id);
      await interaction.reply({
        embeds: [
          createBotEmbed(
            language === "en" ? "Available sources" : "Fuentes disponibles",
            language === "en"
              ? "Current source status by provider."
              : "Estado actual del bot por proveedor.",
            {
            fields: buildSourceFields(context, language)
          })
        ]
      });
    }
  };
}

function buildSourceFields(
  context: CommandContext,
  language: string
): { name: string; value: string }[] {
  const spotifyEnabled = Boolean(
    context.env.spotifyClientId && context.env.spotifyClientSecret
  );
  const enabled = ["YouTube", "YouTube Music (`music.youtube.com`)"];
  const disabled = ["SoundCloud"];

  if (spotifyEnabled) {
    enabled.push(
      language === "en"
        ? "Spotify (tracks and albums — plays via YouTube; playlists blocked by Spotify)"
        : "Spotify (tracks y albums — reproduce via YouTube; playlists bloqueadas por Spotify)"
    );
  } else {
    disabled.unshift("Spotify");
  }

  return [
    { name: language === "en" ? "Enabled" : "Habilitadas", value: enabled.join("\n") },
    { name: language === "en" ? "Disabled" : "Deshabilitadas", value: disabled.join("\n") }
  ];
}
