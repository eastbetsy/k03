import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  MessageFlags, ModalBuilder, PermissionFlagsBits, SlashCommandBuilder, TextInputBuilder,
  TextInputStyle, StringSelectMenuBuilder, GuildScheduledEventStatus, escapeMarkdown, type ChatInputCommandInteraction, type ButtonInteraction,
  type ModalSubmitInteraction, type StringSelectMenuInteraction, type Guild,
} from "discord.js";
import { categories } from "./backlog";
import { database, getSuggestionConfig, saveSuggestionConfig, type BacklogCategory, type Suggestion } from "../storage/backlog";

export const suggestionsCommand = new SlashCommandBuilder()
  .setName("suggestions").setDescription("Submit a suggestion")
  .addSubcommand(sub => sub.setName("backlog").setDescription("Suggest a movie or show for the backlog"))
  .addSubcommand(sub => sub.setName("time").setDescription("Request alternative times for an event"));

export const configCommand = new SlashCommandBuilder()
  .setName("config").setDescription("Configure bot features")
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(sub => sub.setName("suggestions").setDescription("Configure suggestion review and moderation logs")
    .addChannelOption(o => o.setName("review_channel").setDescription("Channel for pending suggestions").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addChannelOption(o => o.setName("mod_log").setDescription("Channel for denied suggestion logs").addChannelTypes(ChannelType.GuildText).setRequired(true)));

class UserError extends Error {}
const permissions = PermissionFlagsBits;
type ReplyInteraction = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction;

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
    if (i.options.getSubcommand() === "time") {
      await i.deferReply({flags: MessageFlags.Ephemeral});
      if (!i.guild) throw new UserError("Use this command in a server.");
      const member = await i.guild.members.fetch(i.user.id);
      const events = await i.guild.scheduledEvents.fetch({cache:false});
      const choices = [...events.values()].filter(event =>
        event.status === GuildScheduledEventStatus.Scheduled &&
        (!event.channelId || i.guild!.channels.cache.get(event.channelId)?.permissionsFor(member)?.has(permissions.ViewChannel))
      ).sort((a,b)=>(a.scheduledStartTimestamp??0)-(b.scheduledStartTimestamp??0));
      if (!choices.length) throw new UserError("There are no upcoming events to select right now.");
      const groups = [];
      for (let n=0;n<choices.length;n+=25) {
        const menu = new StringSelectMenuBuilder().setCustomId("time-request:select:"+i.user.id+":"+n)
          .setPlaceholder(choices.length>25 ? "Select an event ("+(n+1)+"–"+Math.min(n+25,choices.length)+")" : "Choose an event");
        menu.addOptions(choices.slice(n,n+25).map(event=>({
          label:event.name.slice(0,100),value:event.id,
          description:event.scheduledStartAt ? new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(event.scheduledStartAt) : "Upcoming event"
        })));
        groups.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      }
      await i.editReply({content:"**Which event would you like to request a different time for?**",components:groups.slice(0,5)});
      return;
    }
    const labels = { netflix: "Netflix", youtube: "YouTube Premium", kdrama: "K-Drama", other: "Other" };
    const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
      categories.map(category => new ButtonBuilder()
        .setCustomId("backlog-category:" + i.user.id + ":" + category.id)
        .setLabel(labels[category.id]).setStyle(ButtonStyle.Secondary)),
    );
    await i.reply({ content: "**Suggest a movie or show**\nChoose a category below.", components: [buttons], flags: MessageFlags.Ephemeral });
  } catch (error) { await fail(i, error); }
}

export async function handleTimeEventSelect(i: StringSelectMenuInteraction) {
  try {
    const [, , owner] = i.customId.split(":");
    if (!i.guild || owner!==i.user.id) throw new UserError("This event selection is not available to you.");
    await i.showModal(new ModalBuilder().setCustomId("time-request:submit:"+i.values[0]).setTitle("Request Event Times")
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("times").setLabel("Alternative times (one per line)").setStyle(TextInputStyle.Paragraph)
          .setPlaceholder("January 2, 7 PM ET\nSaturday, 6 PM GMT\nJanuary 4, 8:30 PM KST").setRequired(true).setMaxLength(1000)
      )));
  } catch(error) { await fail(i,error); }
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


type TimeRequest = { id: string; event_name: string; channel_id: string; message_id: string | null; closed: boolean };
let timeInit: Promise<Awaited<ReturnType<typeof database>>> | undefined;
function timeDatabase() {
  return timeInit ??= (async () => {
    const db = await database();
    await db`CREATE TABLE IF NOT EXISTS event_time_requests (
      id TEXT PRIMARY KEY, guild TEXT NOT NULL, event_key TEXT NOT NULL, event_name TEXT NOT NULL,
      channel_id TEXT NOT NULL, message_id TEXT, closed BOOLEAN NOT NULL DEFAULT FALSE,
      UNIQUE(guild,event_key)
    )`;
    await db`CREATE TABLE IF NOT EXISTS event_time_choices (
      request_id TEXT NOT NULL REFERENCES event_time_requests(id) ON DELETE CASCADE,
      member_id TEXT NOT NULL, slot BIGINT NOT NULL, PRIMARY KEY(request_id,member_id,slot)
    )`;
    return db;
  })().catch(error => { timeInit = undefined; throw error; });
}

function parseSlots(raw: string): number[] {
  const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length || lines.length > 20) throw new UserError("Enter 1–20 times, one per line.");
  const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  const weekdays = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
  const offsets: Record<string,number> = {UTC:0,GMT:0,Z:0,EST:-300,EDT:-240,CST:-360,CDT:-300,MST:-420,MDT:-360,PST:-480,PDT:-420,BST:60,CET:60,CEST:120,EET:120,EEST:180,IST:330,JST:540,KST:540,SGT:480,HKT:480,PHT:480,AEST:600,AEDT:660,ACST:570,ACDT:630,AWST:480,NZST:720,NZDT:780};
  const regions: Record<string,string> = {ET:"America/New_York",CT:"America/Chicago",MT:"America/Denver",PT:"America/Los_Angeles"};
  const now = Date.now();
  const example = "Try January 2, 7 PM EST or Saturday, 6 PM GMT (one time per line). Include your time zone, such as ET, PT, GMT or KST.";
  const slots = lines.map(line => {
    const m = /^(.*?)\s*,?\s+(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s+([A-Z]{1,5}|[+-]\d{2}:\d{2})$/i.exec(line.replace(/\b([ap])\.?m\.?/gi,"$1M").replace(/(\d)T(?=\d{2}:)/,"$1 ").replace(/(\d)(Z|[+-]\d{2}:\d{2})$/i,"$1 $2"));
    if (!m) throw new UserError("I couldn't read \"" + line.slice(0,100) + "\". " + example);
    const zone = m[5].toUpperCase();
    const region = regions[zone];
    let offset = offsets[zone];
    if (/^[+-]\d{2}:\d{2}$/.test(zone)) {
      const h = Number(zone.slice(1,3)), min = Number(zone.slice(4));
      if (h > 14 || min > 59 || (h === 14 && min !== 0)) throw new UserError("That time zone is not valid. " + example);
      offset = (zone[0] === "-" ? -1 : 1) * (h*60+min);
    }
    if (!region && !Number.isFinite(offset)) throw new UserError("I don't recognize the time zone \"" + zone + "\". " + example);
    const formatter = region ? new Intl.DateTimeFormat("en-CA",{timeZone:region,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}) : undefined;
    function wall(ms:number) {
      if (!formatter) return ms+offset*60000;
      const parts=Object.fromEntries(formatter.formatToParts(new Date(ms)).map(p=>[p.type,p.value]));
      return Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute,+parts.second);
    }
    function instant(local:number) {
      if (!formatter) return local-offset*60000;
      const candidates = [...new Set([local-12*3600000,local+12*3600000].map(t=>local-(wall(t)-t)))].filter(t=>wall(t)===local).sort((a,b)=>a-b);
      if (!candidates.length) throw new UserError("That local time does not exist because of daylight saving. Choose another time.");
      return candidates.find(t=>t>now) ?? candidates[0];
    }
    let hour=Number(m[2]); const minute=Number(m[3]??0);
    if (minute>59 || (m[4] ? hour<1||hour>12 : hour>23)) throw new UserError("Enter a valid time, such as 7 PM or 8:30 PM.");
    if (m[4]) hour=hour%12+(m[4].toUpperCase()==="PM"?12:0);
    const today=new Date(wall(now));
    const date=m[1].trim().replace(/,$/,"").toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g,"$1");
    let local:number;
    const weekday=weekdays.findIndex(d=>date===d||date===d.slice(0,3));
    if (date==="today"||date==="tomorrow"||weekday>=0) {
      const delta=date==="today"?0:date==="tomorrow"?1:(weekday-today.getUTCDay()+7)%7;
      local=Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()+delta,hour,minute);
      if (weekday>=0 && instant(local)<=now) local+=7*86400000;
    } else {
      const iso=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date);
      const named=/^([a-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(date);
      const numeric=/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(date);
      const year=iso?+iso[1]:named?.[3]?+named[3]:numeric?.[3]?+numeric[3]:today.getUTCFullYear();
      const month=iso?+iso[2]-1:named?months.findIndex(d=>named[1]===d||named[1]===d.slice(0,3)):numeric?+numeric[1]-1:-1;
      const day=iso?+iso[3]:named?+named[2]:numeric?+numeric[2]:0;
      const explicit=!!(iso||named?.[3]||numeric?.[3]);
      function valid(y:number) {
        const t=Date.UTC(y,month,day,hour,minute);
        const d=new Date(t);
        return d.getUTCFullYear()===y&&d.getUTCMonth()===month&&d.getUTCDate()===day?t:NaN;
      }
      local=valid(year);
      if (!explicit && (!Number.isFinite(local)||instant(local)<=now)) {
        // A yearless date means its next occurrence, including leap day.
        for(let y=year+1;y<=year+8;y++) {
          const t=valid(y); if(Number.isFinite(t)){local=t;break;}
        }
      }
      if (!Number.isFinite(local)) throw new UserError("That date isn't valid. " + example);
    }
    const ms=instant(local);
    if (ms<=now) throw new UserError("Please choose a time in the future. " + example);
    return Math.floor(ms/1000);
  });
  return [...new Set(slots)];
}

function timePanel(row: TimeRequest, counts: {slot: string; votes: string}[], total: number) {
  const lines = counts.slice(0,20).map(c => {
    const n = Number(c.votes), p = total ? n / total : 0;
    const bars = Math.round(p * 10);
    return "<t:" + c.slot + ":F>\n" + "█".repeat(bars) + "░".repeat(10-bars) + "  " + n + " · " + Math.round(p*100) + "%";
  });
  const embed = new EmbedBuilder().setColor(row.closed ? 0x57F287 : 0xB8A1E3)
    .setTitle(row.closed ? "✦  Event Time Requests · Final Results" : "✦  Event Time Requests")
    .setDescription(escapeMarkdown(row.event_name) + "\n\n" + total + " member(s) responded.\n\n" +
      (lines.join("\n\n") || "No times submitted.") +
      (counts.length > 20 ? "\n\nShowing top 20 of " + counts.length + " proposed times." : ""))
    .setFooter({text: row.closed ? "Requests closed" : "Members: /suggestions time · select the event"});
  return {embeds:[embed], components: row.closed ? [] : [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("time-request:close:" + row.id).setLabel("Close requests").setStyle(ButtonStyle.Secondary)
  )], allowedMentions:{parse: [] as []}};
}

export async function handleTimeRequest(i: ModalSubmitInteraction | ButtonInteraction) {
  try {
    if (!i.guild) throw new UserError("Use this in a server.");
    const guild = i.guild;
    const closing = i.isButton();
    await i.deferReply({flags: MessageFlags.Ephemeral});
    if (closing) {
      const member = await guild.members.fetch({user:i.user.id,force:true});
      if (!member.roles.cache.has("1567763379488039042")) throw new UserError("Only the Co-owner role can close time requests.");
    }
    const db = await timeDatabase();
    const eventId = i.isModalSubmit() ? i.customId.split(":")[2] : "";
    const selected = !closing && eventId ? await guild.scheduledEvents.fetch(eventId).catch(()=>null) : null;
    if (!closing && (!selected || selected.status!==GuildScheduledEventStatus.Scheduled)) throw new UserError("This event is no longer available. Run /suggestions time again.");
    if (selected?.channelId) {
      const member = await guild.members.fetch(i.user.id);
      if (!guild.channels.cache.get(selected.channelId)?.permissionsFor(member)?.has(permissions.ViewChannel)) throw new UserError("This event is not available to you.");
    }
    const event = selected?.name ?? "";
    const slots = i.isModalSubmit() ? parseSlots(i.fields.getTextInputValue("times")) : [];
    if (!closing && !event) throw new UserError("Enter an event name.");
    const config = closing ? undefined : await getSuggestionConfig(guild.id);
    if (!closing && !config) throw new UserError("Ask an administrator to configure /config suggestions.");
    // Save the request and votes before exposing an enabled close button.
    // The message's stored ID is a second, independently verified lookup key.
    const savedId = await db.begin(async tx => {
      if (!closing) await tx`INSERT INTO event_time_requests (id,guild,event_key,event_name,channel_id)
        VALUES (${crypto.randomUUID()},${guild.id},${eventId},${event},${config!.review_channel})
        ON CONFLICT (guild,event_key) DO NOTHING`;
      let rows;
      if (i.isButton()) {
        const buttonId=i.customId.split(":")[2];
        rows=await tx`SELECT * FROM event_time_requests WHERE id=${buttonId} AND guild=${guild.id} FOR UPDATE`;
        if (!rows.length) {
          rows=await tx`SELECT * FROM event_time_requests WHERE guild=${guild.id}
            AND channel_id=${i.channelId} AND message_id=${i.message.id} FOR UPDATE`;
          if (rows.length!==1) {
            console.warn("Time request lookup failed", {guild:guild.id,channel:i.channelId,message:i.message.id,request:buttonId,matches:rows.length});
            throw new UserError("This request message is not linked to a saved request. Submit the event times again to create a new request.");
          }
          console.warn("Recovered time request by message ID", {guild:guild.id,message:i.message.id,request:rows[0].id});
        }
      } else {
        rows=await tx`SELECT * FROM event_time_requests WHERE guild=${guild.id} AND event_key=${eventId} FOR UPDATE`;
      }
      const row = rows[0] as TimeRequest | undefined;
      if (!row) throw new UserError("Request could not be saved. Please try again.");
      if (i.isButton() && (row.message_id !== i.message.id || row.channel_id !== i.channelId)) throw new UserError("Invalid request message.");
      if (row.closed && !closing) throw new UserError("Requests for this event have already closed.");
      if (!closing && row.event_name!==event) {
        await tx`UPDATE event_time_requests SET event_name=${event} WHERE id=${row.id}`;
      }
      if (closing) {
        await tx`UPDATE event_time_requests SET closed=TRUE WHERE id=${row.id}`;
      } else {
        await tx`DELETE FROM event_time_choices WHERE request_id=${row.id} AND member_id=${i.user.id}`;
        for (const slot of slots) await tx`INSERT INTO event_time_choices (request_id,member_id,slot) VALUES (${row.id},${i.user.id},${slot})`;
      }
      return row.id;
    });
    // Re-read committed data under a row lock so concurrent submissions cannot
    // overwrite newer results. A new message is sent without active controls
    // until its ID has also been committed.
    let posted: {delete:()=>Promise<unknown>} | undefined;
    let pendingMessageId: string | undefined;
    try {
      await db.begin(async tx => {
        const [row] = await tx`SELECT * FROM event_time_requests WHERE id=${savedId} AND guild=${guild.id} FOR UPDATE` as TimeRequest[];
        if (!row) throw new Error("Committed time request disappeared");
        const channel = await channelFor(guild,row.channel_id);
        const counts = await tx`SELECT slot::text AS slot, COUNT(*)::text AS votes FROM event_time_choices
          WHERE request_id=${row.id} GROUP BY slot ORDER BY COUNT(*) DESC, slot ASC` as {slot:string;votes:string}[];
        const [result] = await tx`SELECT COUNT(DISTINCT member_id)::text AS total FROM event_time_choices WHERE request_id=${row.id}`;
        const panel = timePanel(row,counts,Number(result.total));
        let message = null;
        if (row.message_id) {
          try { message=await channel.messages.fetch(row.message_id); }
          catch(error) { if (Number((error as {code?:number}).code)!==10008) throw error; }
        }
        if (message) await message.edit(panel);
        else {
          if (closing) throw new Error("Request message disappeared during closing");
          message = await channel.send({...panel,components:[]});
          posted=message;
          pendingMessageId=message.id;
          await tx`UPDATE event_time_requests SET message_id=${message.id} WHERE id=${row.id}`;
        }
      });
    } catch(error) {
      if(posted) await posted.delete().catch(console.error);
      console.error("Time request saved but panel update failed",error);
      await i.editReply(closing ? "Requests are closed in the database, but the results message could not be updated. Try Close requests again to refresh it." : "Your times are saved, but the results message could not be updated. Submit again to refresh it.");
      return;
    }
    if(pendingMessageId) {
      try {
        await db.begin(async tx=>{
          const [row]=await tx`SELECT * FROM event_time_requests WHERE id=${savedId} AND guild=${guild.id} FOR UPDATE` as TimeRequest[];
          if(!row || row.message_id!==pendingMessageId || row.closed) return;
          const channel=await channelFor(guild,row.channel_id);
          const message=await channel.messages.fetch(pendingMessageId);
          await message.edit({components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("time-request:close:"+row.id).setLabel("Close requests").setStyle(ButtonStyle.Secondary)
          )]});
        });
      } catch(error) {
        console.error("Time request saved but close button could not be enabled",error);
        await i.editReply("Your times are saved. The results message was posted, but the close button could not be enabled. Submit again to refresh it.");
        return;
      }
    }
    await i.editReply(closing ? "Time requests closed. Final results are displayed." : "Your requested times were saved. Submitting again for the same event replaces your previous times.");
  } catch (error) { await fail(i,error); }
}
