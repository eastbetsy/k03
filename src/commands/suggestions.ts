import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  MessageFlags, ModalBuilder, PermissionFlagsBits, SlashCommandBuilder, TextInputBuilder,
  TextInputStyle, escapeMarkdown, type ChatInputCommandInteraction, type ButtonInteraction,
  type ModalSubmitInteraction, type Guild,
} from "discord.js";
import { categories } from "./backlog";
import { database, getSuggestionConfig, saveSuggestionConfig, type BacklogCategory, type Suggestion } from "../storage/backlog";

export const suggestionsCommand = new SlashCommandBuilder()
  .setName("suggestions").setDescription("Submit a suggestion")
  .addSubcommand(sub => sub.setName("backlog").setDescription("Suggest a movie or show for the backlog"));

export const configCommand = new SlashCommandBuilder()
  .setName("config").setDescription("Configure bot features")
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(sub => sub.setName("suggestions").setDescription("Configure suggestion review and moderation logs")
    .addChannelOption(o => o.setName("review_channel").setDescription("Channel for pending suggestions").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addChannelOption(o => o.setName("mod_log").setDescription("Channel for denied suggestion logs").addChannelTypes(ChannelType.GuildText).setRequired(true)));

class UserError extends Error {}
const permissions = PermissionFlagsBits;
type ReplyInteraction = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;

async function fail(i: ReplyInteraction, error: unknown) {
  if (!(error instanceof UserError)) console.error("Suggestion action failed", error);
  const content = error instanceof UserError ? error.message : "This action could not be completed. Please try again or contact an administrator.";
  if (i.deferred || i.replied) await i.editReply({ content }).catch(console.error);
  else await i.reply({ content, flags: MessageFlags.Ephemeral }).catch(console.error);
}

async function channelFor(guild: Guild, id: string) {
  const channel = await guild.channels.fetch(id).catch(() => null);
  const me = guild.members.me ?? await guild.members.fetchMe();
  if (channel?.type !== ChannelType.GuildText ||
    !channel.permissionsFor(me)?.has([permissions.ViewChannel, permissions.SendMessages, permissions.EmbedLinks])) {
    throw new UserError("The configured channel is unavailable or the bot lacks View Channel, Send Messages or Embed Links.");
  }
  return channel;
}

function categoryFor(raw: string): BacklogCategory | undefined {
  const value = raw.trim().toLowerCase().replace(/[\s-]+/g, "");
  if (value === "netflix") return "netflix";
  if (["youtube", "youtubepremium", "yt", "ytpremium"].includes(value)) return "youtube";
  if (["kdrama", "koreandrama"].includes(value)) return "kdrama";
  if (value === "other") return "other";
}

function suggestionEmbed(s: Suggestion, status: Suggestion["status"] = s.status, moderator?: string) {
  const category = categories.find(c => c.id === s.category)!;
  return new EmbedBuilder().setColor(status === "accepted" ? 0x57F287 : status === "denied" ? 0xED4245 : 0xB8A1E3)
    .setTitle(status === "pending" ? "✦  Backlog Suggestion" : status === "accepted" ? "Backlog Suggestion · Accepted" : "Backlog Suggestion · Denied")
    .addFields(
      { name: "Title", value: escapeMarkdown(s.title) },
      { name: "Category", value: category.name, inline: true },
      { name: "Suggested by", value: "<@" + s.author_id + ">", inline: true },
      { name: "Status", value: status[0].toUpperCase() + status.slice(1), inline: true },
      ...(moderator ? [{ name: "Reviewed by", value: "<@" + moderator + ">", inline: true }] : []),
    ).setFooter({ text: "Suggestion ID: " + s.id }).setTimestamp();
}

function controls(id: string, disabled = false) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("backlog-review:accept:" + id).setLabel("Accept").setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId("backlog-review:deny:" + id).setLabel("Deny").setStyle(ButtonStyle.Danger).setDisabled(disabled),
  );
}

export async function handleConfig(i: ChatInputCommandInteraction) {
  try {
    if (!i.guild || !i.memberPermissions?.has(permissions.Administrator)) throw new UserError("Only administrators can configure suggestions.");
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const review = await channelFor(i.guild, i.options.getChannel("review_channel", true).id);
    const log = await channelFor(i.guild, i.options.getChannel("mod_log", true).id);
    await saveSuggestionConfig(i.guild.id, review.id, log.id);
    await i.editReply({ content: "Suggestion configuration saved.\nReview channel: <#" + review.id + ">\nModeration log: <#" + log.id + ">", allowedMentions: { parse: [] } });
  } catch (error) { await fail(i, error); }
}

export async function handleSuggestions(i: ChatInputCommandInteraction) {
  try {
    if (!i.guildId) throw new UserError("Use this command in a server.");
    const labels = { netflix: "Netflix", youtube: "YouTube Premium", kdrama: "K-Drama", other: "Other" };
    const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
      categories.map(category => new ButtonBuilder()
        .setCustomId("backlog-category:" + i.user.id + ":" + category.id)
        .setLabel(labels[category.id]).setStyle(ButtonStyle.Secondary)),
    );
    await i.reply({ content: "**Suggest a movie or show**\nChoose a category below.", components: [buttons], flags: MessageFlags.Ephemeral });
  } catch (error) { await fail(i, error); }
}

export async function handleSuggestionCategory(i: ButtonInteraction) {
  try {
    const [, owner, rawCategory] = i.customId.split(":");
    const category = categoryFor(rawCategory ?? "");
    if (!i.guildId || i.user.id !== owner || !category) throw new UserError("This category selection is not available to you.");
    const modal = new ModalBuilder().setCustomId("backlog-suggest:" + category).setTitle("Suggest a Movie or Show")
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("title").setLabel("Movie or show title").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(150),
      ));
    await i.showModal(modal);
  } catch (error) { await fail(i, error); }
}

export async function handleSuggestionForm(i: ModalSubmitInteraction) {
  try {
    if (!i.guild) throw new UserError("Use this form in a server.");
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const title = i.fields.getTextInputValue("title").trim().replace(/\s+/g, " ");
    const category = categoryFor(i.customId.split(":")[1] ?? "");
    if (!title || title.length > 150 || !category) throw new UserError("Enter a valid title and select a category.");
    if (categories.find(c => c.id === category)!.titles.some(t => t.toLowerCase() === title.toLowerCase())) throw new UserError("That title is already on the backlog.");
    const config = await getSuggestionConfig(i.guild.id);
    if (!config) throw new UserError("Suggestions have not been configured. Ask an administrator to run /config suggestions.");
    const channel = await channelFor(i.guild, config.review_channel);
    const db = await database();
    const id = crypto.randomUUID();
    const [s] = await db`INSERT INTO backlog_suggestions (id,guild,author_id,title,category,review_channel)
      VALUES (${id},${i.guild.id},${i.user.id},${title},${category},${channel.id})
      ON CONFLICT DO NOTHING RETURNING *` as Suggestion[];
    if (!s) throw new UserError("That title is already pending review or on the backlog.");
    let message;
    try {
      message = await channel.send({ embeds: [suggestionEmbed(s)], components: [controls(id, true)], allowedMentions: { parse: [] } });
      await db`UPDATE backlog_suggestions SET review_message=${message.id} WHERE id=${id}`;
      await message.edit({ components: [controls(id)] });
    } catch (error) {
      if (message) await message.delete().catch(console.error);
      await db`DELETE FROM backlog_suggestions WHERE id=${id} AND status='pending'`;
      throw error;
    }
    await i.editReply("Your suggestion has been submitted for administrator review.");
  } catch (error) { await fail(i, error); }
}

export async function handleSuggestionReview(i: ButtonInteraction) {
  try {
    if (!i.guild || !i.memberPermissions?.has(permissions.Administrator)) throw new UserError("Only administrators can accept or deny suggestions.");
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = i.guild;
    const [, action, id] = i.customId.split(":");
    if (!id || !["accept", "deny"].includes(action)) throw new UserError("Invalid suggestion action.");
    const db = await database();
    const status = action === "accept" ? "accepted" : "denied";
    const config = action === "deny" ? await getSuggestionConfig(guild.id) : undefined;
    const log = config ? await channelFor(guild, config.mod_log_channel) : undefined;
    if (action === "deny" && !log) throw new UserError("Configure a moderation log before denying suggestions.");
    const s = await db.begin(async tx => {
      const [row] = await tx`SELECT * FROM backlog_suggestions WHERE id=${id} AND guild=${guild.id} FOR UPDATE` as Suggestion[];
      if (!row || row.review_channel !== i.channelId || row.review_message !== i.message.id) throw new UserError("This review message is invalid.");
      if (row.status !== "pending") throw new UserError("This suggestion has already been reviewed.");
      let logMessage: string | null = null;
      if (status === "denied" && log) {
        const message = await log.send({ embeds: [suggestionEmbed(row, status, i.user.id)], allowedMentions: { parse: [] } });
        logMessage = message.id;
      }
      await tx`UPDATE backlog_suggestions SET status=${status}, moderator=${i.user.id}, decided_at=NOW(), log_message=${logMessage} WHERE id=${id}`;
      return row;
    });
    try {
      await i.message.edit({ embeds: [suggestionEmbed(s, status, i.user.id)], components: [controls(id, true)], allowedMentions: { parse: [] } });
    } catch (error) {
      console.error("Suggestion decision saved but review message update failed", error);
      await i.editReply("Decision saved, but the review message could not be updated. The buttons cannot change the saved decision.");
      return;
    }
    await i.editReply(status === "accepted" ? "Suggestion accepted and added to /backlog." : "Suggestion denied and recorded in the moderation log.");
  } catch (error) { await fail(i, error); }
}
