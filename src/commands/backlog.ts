import { EmbedBuilder, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

export const backlogCommand = new SlashCommandBuilder()
  .setName("backlog")
  .setDescription("View the movie and show watchlist");

const categories = [
  { name: "🍿  Netflix", titles: ["KPop Demon Hunters", "BLACKPINK: Light Up the Sky"] },
  { name: "▶️  YouTube Premium", titles: ["BLACKPINK HOUSE", "LE SSERAFIM: The World Is My Oyster", "Red Velvet Level Up", "LE SSERAFIM LENIVERSE"] },
  { name: "🎬  K-Drama", titles: ["Doona!", "Castaway Diva"] },
];

export async function handleBacklog(interaction: ChatInputCommandInteraction) {
  const embed = new EmbedBuilder()
    .setColor(0xB8A1E3)
    .setTitle("✦  The Watchlist")
    .setDescription("*Movies, idol content & dramas to watch next.*\n\n━━━━━━━━━━━━━━━━━━━━")
    .addFields(categories.map(category => ({
      name: `${category.name}  ·  ${category.titles.length} titles`,
      value: category.titles.map(title => "›  **" + title + "**").join("\n") + "\n\u200b",
      inline: false,
    })))
    .setFooter({ text: `${categories.reduce((total, category) => total + category.titles.length, 0)} titles • 3 categories` });
  await interaction.reply({ embeds: [embed] });
}
