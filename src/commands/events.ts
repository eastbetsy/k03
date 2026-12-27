import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, GuildScheduledEventStatus,
  MessageFlags, SlashCommandBuilder, escapeMarkdown, type Guild, type GuildScheduledEvent,
  type ChatInputCommandInteraction, type ButtonInteraction,
} from "discord.js";
import { database } from "../storage/backlog";

export const eventsCommand = new SlashCommandBuilder().setName("events")
  .setDescription("View current, upcoming and past Discord scheduled events");

type EventRow = { id: string; name: string; starts: string; status: string; channel_id: string | null };
let init: Promise<Awaited<ReturnType<typeof database>>> | undefined;
function eventDb() {
  return init ??= (async () => {
    const db = await database();
    await db`CREATE TABLE IF NOT EXISTS discord_event_archive (
      guild TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, starts BIGINT NOT NULL,
      status TEXT NOT NULL, channel_id TEXT, PRIMARY KEY(guild,id)
    )`;
    return db;
  })().catch(e => { init = undefined; throw e; });
}
function statusOf(event: GuildScheduledEvent) {
  switch (event.status) {
    case GuildScheduledEventStatus.Active: return "Current";
    case GuildScheduledEventStatus.Completed: return "Completed";
    case GuildScheduledEventStatus.Canceled: return "Cancelled";
    default: return "Upcoming";
  }
}
export async function recordEvent(event: GuildScheduledEvent, deleted = false) {
  const db = await eventDb();
  const status = statusOf(event);
  const final = deleted && (status === "Upcoming" || status === "Current") ? "Removed" : status;
  if (!event.scheduledStartTimestamp) return;
  await db`INSERT INTO discord_event_archive (guild,id,name,starts,status,channel_id)
    VALUES (${event.guildId},${event.id},${event.name},${Math.floor(event.scheduledStartTimestamp/1000)},${final},${event.channelId})
    ON CONFLICT(guild,id) DO UPDATE SET name=EXCLUDED.name,starts=EXCLUDED.starts,status=EXCLUDED.status,channel_id=EXCLUDED.channel_id`;
}
export async function syncEvents(guild: Guild) {
  const events = await guild.scheduledEvents.fetch({cache: false});
  for (const event of events.values()) await recordEvent(event);
  // Missing events may have ended or been removed while the bot was offline.
  // Do not invent a completion status.
  const db = await eventDb();
  const rows = await db`SELECT id FROM discord_event_archive WHERE guild=${guild.id} AND status IN ('Upcoming','Current')`;
  for (const row of rows) if (!events.has(row.id)) {
    await db`UPDATE discord_event_archive SET status='Unavailable' WHERE guild=${guild.id} AND id=${row.id} AND status IN ('Upcoming','Current')`;
  }
}
const size = 12;
async function render(i: ChatInputCommandInteraction | ButtonInteraction, page: number) {
  if (!i.guild) throw new Error("Server only");
  const db = await eventDb();
  const all = await db`SELECT id,name,starts::text AS starts,status,channel_id FROM discord_event_archive WHERE guild=${i.guild.id}
    ORDER BY CASE status WHEN 'Current' THEN 0 WHEN 'Upcoming' THEN 1 ELSE 2 END,
    CASE WHEN status IN ('Current','Upcoming') THEN starts END ASC,
    CASE WHEN status NOT IN ('Current','Upcoming') THEN starts END DESC,id` as EventRow[];
  // Do not expose event names for channels the viewer cannot see.
  const member = await i.guild.members.fetch(i.user.id);
  const rows = all.filter(row => {
    if (!row.channel_id) return true;
    const channel = i.guild!.channels.cache.get(row.channel_id);
    return !!channel?.permissionsFor(member)?.has("ViewChannel");
  });
  const pages = Math.max(1,Math.ceil(rows.length/size));
  page = Math.max(0,Math.min(page,pages-1));
  const items = rows.slice(page*size,(page+1)*size);
  const fields = items.map(row => ({
    name: escapeMarkdown(row.name).slice(0,256),
    value: row.status + "  •  <t:" + row.starts + ":f>" +
      (["Current","Upcoming"].includes(row.status) ? "  •  [Event](https://discord.com/events/"+i.guildId+"/"+row.id+")" : ""),
  }));
  const count = (s:string) => rows.filter(r=>r.status===s).length;
  const embed = new EmbedBuilder().setTitle("✦  Server Events").setColor(0xB8A1E3)
    .setDescription("**Current:** "+count("Current")+"  ·  **Upcoming:** "+count("Upcoming")+"  ·  **Past / unavailable:** "+(rows.length-count("Current")-count("Upcoming"))+
      "\n"+(rows.length ? "" : "\nNo recorded events."))
    .addFields(fields).setFooter({text:"Page "+(page+1)+" / "+pages+" · "+rows.length+" recorded events · Times shown locally"});
  return {embeds:[embed],components: pages===1 ? [] : [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("events-page:"+i.user.id+":"+(page-1)).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(page===0),
    new ButtonBuilder().setCustomId("events-page:"+i.user.id+":"+(page+1)).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(page===pages-1)
  )],allowedMentions:{parse:[] as []}};
}
export async function handleEvents(i: ChatInputCommandInteraction) {
  if (!i.guild) { await i.reply({content:"Use this command in a server.",flags:MessageFlags.Ephemeral}); return; }
  await i.deferReply({flags:MessageFlags.Ephemeral});
  try {
    await syncEvents(i.guild);
    await i.editReply(await render(i,0));
  } catch(e) { console.error("Events lookup failed",e); await i.editReply("Unable to retrieve server events. Try again later."); }
}
export async function handleEventsPage(i: ButtonInteraction) {
  const [,owner,page] = i.customId.split(":");
  if (owner!==i.user.id) { await i.reply({content:"Run /events to view your own list.",flags:MessageFlags.Ephemeral}); return; }
  await i.deferUpdate();
  try { await i.editReply(await render(i,Number(page)||0)); }
  catch(e) { console.error("Events page failed",e); await i.followUp({content:"Unable to load this page.",flags:MessageFlags.Ephemeral}); }
}
