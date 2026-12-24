import { EmbedBuilder, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

export const backlogCommand = new SlashCommandBuilder()
  .setName("backlog")
  .setDescription("View the movie and show watchlist");

const categories = [
  { name: "Netflix", titles: ["KPop Demon Hunters", "BLACKPINK: Light Up the Sky"] },
  { name: "YouTube Premium", titles: ["BLACKPINK HOUSE", "LE SSERAFIM: The World Is My Oyster", "Red Velvet Level Up", "LE SSERAFIM LENIVERSE"] },
  { name: "K-Drama", titles: ["Doona!", "Castaway Diva"] },
];

export async function handleBacklog(interaction: ChatInputCommandInteraction) {
  const embed = new EmbedBuilder()
    .setTitle("Movie & Show Backlog")
    .addFields(categories.map(category => ({
      name: category.name,
      value: category.titles.map(title => "• " + title).join("\n"),
    })));
  await interaction.reply({ embeds: [embed] });
}
