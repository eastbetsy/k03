import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder, StringSelectMenuBuilder, escapeMarkdown, type ChatInputCommandInteraction, type ButtonInteraction, type StringSelectMenuInteraction } from "discord.js";
import { approvedTitles, type BacklogCategory } from "../storage/backlog";

export const backlogCommand = new SlashCommandBuilder()
  .setName("backlog")
  .setDescription("View the movie and show watchlist");

export const categories: Array<{ id: BacklogCategory; name: string; titles: string[] }> = [
  { id: "netflix", name: "🍿  Netflix", titles: ["KPop Demon Hunters", "BLACKPINK: Light Up the Sky"] },
  { id: "youtube", name: "▶️  YouTube Premium", titles: ["BLACKPINK HOUSE", "LE SSERAFIM: The World Is My Oyster", "Red Velvet Level Up", "LE SSERAFIM LENIVERSE"] },
  { id: "kdrama", name: "🎬  K-Drama", titles: ["Doona!", "Castaway Diva"] },
  { id: "other", name: "📺  Other", titles: [] },
];

type Filter = "all" | BacklogCategory;
const pageSize = 8;
const filters: Filter[] = ["all", "netflix", "youtube", "kdrama", "other"];

async function view(guildId: string | null, owner: string, filter: Filter, requestedPage: number) {
  let approved: Awaited<ReturnType<typeof approvedTitles>> = [];
  let unavailable = false;
  if (guildId) {
    try { approved = await approvedTitles(guildId); }
    catch (error) { console.error("Backlog storage unavailable", error); unavailable = true; }
  }
  const groups = categories.map(category => ({
    ...category,
    titles: [...category.titles, ...approved.filter(item => item.category === category.id).map(item => item.title)],
  }));
  const total = groups.reduce((n, group) => n + group.titles.length, 0);
  const entries = groups.filter(group => filter === "all" || group.id === filter)
    .flatMap(group => group.titles.map(title => ({ group, title })));
  // Bound both title count and rendered text length to Discord's embed limits.
  const pages: Array<typeof entries> = [[]];
  let chars = 0;
  for (const entry of entries) {
    const size = escapeMarkdown(entry.title).length + entry.group.name.length + 12;
    let page = pages[pages.length - 1];
    if (page.length >= pageSize || (page.length && chars + size > 3000)) {
      page = []; pages.push(page); chars = 0;
    }
    page.push(entry); chars += size;
  }
  const page = Math.max(0, Math.min(requestedPage, pages.length - 1));
  const lines: string[] = [];
  let last = "";
  for (const entry of pages[page]) {
    if (entry.group.id !== last) {
      if (lines.length) lines.push("");
      lines.push("**" + entry.group.name + " · " + entry.group.titles.length + "**");
      last = entry.group.id;
    }
    lines.push("› " + escapeMarkdown(entry.title));
  }
  const first = pages.slice(0, page).reduce((n, p) => n + p.length, 0) + 1;
  const lastIndex = first + pages[page].length - 1;
  const embed = new EmbedBuilder().setColor(0xB8A1E3)
    .setTitle("✦  The Watchlist")
    .setDescription(lines.join("\n") || "*No titles in this category yet.*")
    .setFooter({ text: `Page ${page + 1}/${pages.length}  •  ${entries.length ? first + "–" + lastIndex : "0"} of ${entries.length} shown  •  ${total} total` + (unavailable ? " • Saved additions unavailable" : "") });
  const menu = new StringSelectMenuBuilder().setCustomId("backlog-view:filter:" + owner)
    .setPlaceholder("Choose a category")
    .addOptions([
      { label: "All categories", value: "all", description: total + " titles", default: filter === "all" },
      ...groups.map(group => ({ label: group.id === "netflix" ? "Netflix" : group.id === "youtube" ? "YouTube Premium" : group.id === "kdrama" ? "K-Drama" : "Other", value: group.id, description: group.titles.length + " titles", default: filter === group.id })),
    ]);
  const nav = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`backlog-view:page:${owner}:${filter}:${Math.max(0, page - 1)}:prev`).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
    new ButtonBuilder().setCustomId(`backlog-view:page:${owner}:${filter}:${page + 1}:next`).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(page >= pages.length - 1),
  );
  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu), ...(pages.length > 1 ? [nav] : [])], allowedMentions: { parse: [] as [] } };
}

export async function handleBacklog(interaction: ChatInputCommandInteraction) {
  await interaction.deferReply();
  await interaction.editReply(await view(interaction.guildId, interaction.user.id, "all", 0));
}

export async function handleBacklogView(interaction: ButtonInteraction | StringSelectMenuInteraction) {
  const [, action, owner, selected, rawPage] = interaction.customId.split(":");
  if (interaction.user.id !== owner) {
    await interaction.reply({ content: "Only the person who opened this watchlist can navigate it. Run /backlog to open your own.", flags: MessageFlags.Ephemeral });
    return;
  }
  const filter = (interaction.isStringSelectMenu() ? interaction.values[0] : selected) as Filter;
  const page = action === "filter" ? 0 : Number(rawPage);
  if (!filters.includes(filter) || !Number.isSafeInteger(page) || page < 0) {
    await interaction.reply({ content: "Invalid watchlist selection.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();
  await interaction.editReply(await view(interaction.guildId, owner, filter, page));
}
