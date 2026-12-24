import { EmbedBuilder, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";
import { approvedTitles, type BacklogCategory } from "../storage/backlog";

export const backlogCommand = new SlashCommandBuilder()
  .setName("backlog")
  .setDescription("View the movie and show watchlist");

export const categories: Array<{ id: BacklogCategory; name: string; titles: string[] }> = [
  { id: "netflix", name: "🍿  Netflix", titles: ["KPop Demon Hunters", "BLACKPINK: Light Up the Sky"] },
  { id: "youtube", name: "▶️  YouTube Premium", titles: ["BLACKPINK HOUSE", "LE SSERAFIM: The World Is My Oyster", "Red Velvet Level Up", "LE SSERAFIM LENIVERSE"] },
  { id: "kdrama", name: "🎬  K-Drama", titles: ["Doona!", "Castaway Diva"] },
];

export async function handleBacklog(interaction: ChatInputCommandInteraction) {
  await interaction.deferReply();
  let approved: Awaited<ReturnType<typeof approvedTitles>> = [];
  let unavailable = false;
  if (interaction.guildId) {
    try { approved = await approvedTitles(interaction.guildId); }
    catch (error) { console.error("Backlog storage unavailable", error); unavailable = true; }
  }
  const groups = categories.map(category => ({
    ...category,
    titles: [...category.titles, ...approved.filter(item => item.category === category.id).map(item => item.title)],
  }));
  const fields: Array<{name: string; value: string; inline: false}> = [];
  for (const group of groups) {
    let lines: string[] = [];
    let length = 0;
    let part = 1;
    const flush = () => {
      fields.push({name: part === 1 ? `${group.name}  ·  ${group.titles.length} titles` : `${group.name} (continued)`, value: lines.join("\n") + "\n\u200b", inline: false});
      lines = []; length = 0; part++;
    };
    for (const title of group.titles) {
      const line = "›  " + escapeMarkdown(title);
      if (lines.length && length + line.length + 3 > 1024) flush();
      lines.push(line); length += line.length + 1;
    }
    if (lines.length) flush();
  }
  const total = groups.reduce((n, group) => n + group.titles.length, 0);
  const pages: Array<typeof fields> = [];
  for (let n = 0; n < fields.length; n += 4) pages.push(fields.slice(n, n + 4));
  const embeds = pages.map((page, index) => new EmbedBuilder()
    .setColor(0xB8A1E3)
    .setTitle("✦  The Watchlist" + (pages.length > 1 ? ` · ${index + 1}/${pages.length}` : ""))
    .setDescription("*Movies, idol content & dramas to watch next.*\n\n━━━━━━━━━━━━━━━━━━━━")
    .addFields(page)
    .setFooter({ text: `${total} titles • 3 categories` + (unavailable ? " • Approved suggestions temporarily unavailable" : "") }));
  await interaction.editReply({ embeds: [embeds[0]], allowedMentions: { parse: [] } });
  for (const embed of embeds.slice(1)) await interaction.followUp({ embeds: [embed], allowedMentions: { parse: [] } });
}
