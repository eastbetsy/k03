import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, GuildScheduledEventStatus,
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
    await db`CREATE TABLE IF NOT EXISTS discord_event_tables (
      guild TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT NOT NULL,
      page INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(guild,channel_id)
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
async function render(guild: Guild, page: number) {
  const db = await eventDb();
  const all = await db`SELECT id,name,starts::text AS starts,status,channel_id FROM discord_event_archive WHERE guild=${guild.id}
    ORDER BY CASE status WHEN 'Current' THEN 0 WHEN 'Upcoming' THEN 1 ELSE 2 END,
    CASE WHEN status IN ('Current','Upcoming') THEN starts END ASC,
    CASE WHEN status NOT IN ('Current','Upcoming') THEN starts END DESC,id` as EventRow[];
  // A shared table must not reveal events in private channels.
  const rows = all.filter(row => {
    if (!row.channel_id) return true;
    const channel = guild.channels.cache.get(row.channel_id);
    return !!channel?.permissionsFor(guild.roles.everyone)?.has("ViewChannel");
  });
  const pages = Math.max(1,Math.ceil(rows.length/size));
  page = Math.max(0,Math.min(page,pages-1));
  const items = rows.slice(page*size,(page+1)*size);
  const count = (s:string) => rows.filter(r=>r.status===s).length;
  const sections = [
    { title: "Current Events", matches: (r:EventRow)=>r.status==="Current" },
    { title: "Upcoming Events", matches: (r:EventRow)=>r.status==="Upcoming" },
    { title: "Past Events", matches: (r:EventRow)=>!["Current","Upcoming"].includes(r.status) },
  ];
  const blocks=sections.map(section=>{
    const entries=items.filter(section.matches).map(event=>{
      const name=escapeMarkdown(event.name);
      const live=["Current","Upcoming"].includes(event.status);
      const title=live ? "["+name+"](https://discord.com/events/"+guild.id+"/"+event.id+")" : name;
      return "**"+title+"**\n<t:"+event.starts+":F>"+(live ? "" : " · "+event.status);
    });
    return entries.length ? "### "+section.title+"\n"+entries.join("\n\n") : "";
  }).filter(Boolean);
  const container = new ContainerBuilder().setAccentColor(0xB8A1E3)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      "## ✦  Server Events\n**Current:** "+count("Current")+"  ·  **Upcoming:** "+count("Upcoming")+"  ·  **Past:** "+(rows.length-count("Current")-count("Upcoming"))
    ));
  for (const block of blocks.length ? blocks : ["No recorded events."]) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(block));
  }
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    "-# Page "+(page+1)+" / "+pages+" · "+rows.length+" recorded events · Times shown locally"
  ));
  if (pages>1) container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("events-page:shared:"+(page-1)).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(page===0),
    new ButtonBuilder().setCustomId("events-page:shared:"+(page+1)).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(page===pages-1)
  ));
  return {flags:MessageFlags.IsComponentsV2 as MessageFlags.IsComponentsV2,components:[container],allowedMentions:{parse:[] as []}};

}
type TableRow = {channel_id:string;message_id:string;page:number};
const queue = new Map<string,Promise<unknown>>();
function serialized<T>(guild: Guild, work:()=>Promise<T>):Promise<T> {
  const next = (queue.get(guild.id) ?? Promise.resolve()).catch(()=>{}).then(work);
  queue.set(guild.id,next);
  void next.finally(()=>{if(queue.get(guild.id)===next) queue.delete(guild.id);}).catch(()=>{});
  return next;
}
async function editTables(guild: Guild) {
  const db = await eventDb();
  const tables = await db`SELECT channel_id,message_id,page FROM discord_event_tables WHERE guild=${guild.id}` as TableRow[];
  for (const table of tables) {
    try {
      const channel = await guild.channels.fetch(table.channel_id);
      if (!channel?.isTextBased() || !("messages" in channel)) continue;
      const message = await channel.messages.fetch(table.message_id);
      await message.edit({...await render(guild,Number(table.page)),content:null,embeds:[],attachments:[]});
    } catch(e) {
      // Only forget a confirmed deleted message/channel; never create replacements automatically.
      if ([10008,10003].includes(Number((e as {code?:number}).code))) {
        await db`DELETE FROM discord_event_tables WHERE guild=${guild.id} AND channel_id=${table.channel_id} AND message_id=${table.message_id}`;
      } else console.error("Live events table refresh failed",e);
    }
  }
}
export function refreshEventTables(guild: Guild) {
  return serialized(guild,async()=>{await syncEvents(guild);await editTables(guild);});
}
export function recordAndRefreshEvent(event: GuildScheduledEvent, deleted=false) {
  const guild=event.guild;
  if (!guild) return recordEvent(event,deleted);
  return serialized(guild,async()=>{await recordEvent(event,deleted);await editTables(guild);});
}
export async function handleEvents(i: ChatInputCommandInteraction) {
  if (!i.guild || !i.channel?.isTextBased() || !("messages" in i.channel) || !("send" in i.channel)) {
    await i.reply({content:"Use this command in a server text channel.",flags:MessageFlags.Ephemeral}); return;
  }
  const guild=i.guild, channel=i.channel;
  await i.deferReply({flags:MessageFlags.Ephemeral});
  try {
    const message = await serialized(guild,async()=>{
      await syncEvents(guild);
      const db=await eventDb();
      const [saved]=await db`SELECT message_id,page FROM discord_event_tables WHERE guild=${guild.id} AND channel_id=${channel.id}`;
      let existing=null;
      if(saved) {
        try {existing=await channel.messages.fetch(saved.message_id);}
        catch(e) {if(Number((e as {code?:number}).code)!==10008) throw e;}
      }
      if(!existing) {
        const pins=await channel.messages.fetchPinned();
        existing=pins.find(m=>m.author.id===i.client.user.id && (m.embeds.some(embed=>embed.title==="✦  Server Events") || m.content.startsWith("**✦  Server Events**") || (m.flags.has(MessageFlags.IsComponentsV2) && m.components.some(component=>JSON.stringify(component.toJSON()).includes("## ✦  Server Events")))))??null;
      }
      const panel=await render(guild,0);
      const message=existing ? await existing.edit({...panel,content:null,embeds:[],attachments:[]}) : await channel.send(panel);
      await db`INSERT INTO discord_event_tables (guild,channel_id,message_id,page) VALUES (${guild.id},${channel.id},${message.id},0)
        ON CONFLICT(guild,channel_id) DO UPDATE SET message_id=EXCLUDED.message_id,page=0`;
      return message;
    });
    await i.editReply({content:"Events list is live: "+message.url});
  } catch(e) { console.error("Events lookup failed",e); await i.editReply("Unable to retrieve server events. Try again later."); }
}
export async function handleEventsPage(i: ButtonInteraction) {
  const [,owner,page]=i.customId.split(":");
  if (!i.guild || (owner!=="shared" && owner!==i.user.id)) {
    await i.reply({content:"Run /events to view the list.",flags:MessageFlags.Ephemeral});return;
  }
  const guild=i.guild;
  await i.deferUpdate();
  try {
    await serialized(guild,async()=>{
      const db=await eventDb();
      const panel=await render(guild,Number(page)||0);
      await i.message.edit({...panel,content:null,embeds:[],attachments:[]});
      await db`UPDATE discord_event_tables SET page=${Math.max(0,Number(page)||0)} WHERE guild=${guild.id} AND channel_id=${i.channelId} AND message_id=${i.message.id}`;
    });
  } catch(e) { console.error("Events page failed",e); await i.followUp({content:"Unable to load this page.",flags:MessageFlags.Ephemeral}); }
}
