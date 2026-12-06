import { SQL } from "bun";
import { ChannelType, EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction, type GuildMember, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type Guild, type GuildChannel, type Message } from "discord.js";
import { environment } from "../config/environment";

const houses = [
  { name: "SM", emoji: "🩷", color: 0xff8db5 },
  { name: "YG", emoji: "🖤", color: 0x222222 },
  { name: "JYP", emoji: "💚", color: 0x39b86b },
  { name: "HYBE", emoji: "💜", color: 0x9364d9 },
] as const;
const databaseUrl = Bun.env.DATABASE_URL;
if (!databaseUrl) throw new Error("Missing environment variable: DATABASE_URL");
const db = new SQL(databaseUrl);
await db`CREATE TABLE IF NOT EXISTS sorting (guild TEXT PRIMARY KEY, channel TEXT NOT NULL, message TEXT NOT NULL, roles TEXT NOT NULL)`;
await db`CREATE TABLE IF NOT EXISTS sorting_versions (guild TEXT PRIMARY KEY, version TEXT NOT NULL)`;
type Panel = { channel: string; message: string; roles: string };
const panel = async (guild: string): Promise<Panel | undefined> => (await db`SELECT channel,message,roles FROM sorting WHERE guild=${guild}`)[0];
const locks = new Set<string>();
const description = [
"Welcome, trainee! Before beginning your journey, you must pledge your allegiance to one of our four houses.",
"Your house should represent the entertainment company whose groups, idols, soloists, and artists you listen to, follow, and support the most. Consider your ultimate biases, favorite discographies, and the artists whose comebacks, releases, and activities you find yourself anticipating most often.",
"If you support artists across multiple companies, choose the house you feel most connected to overall.",
"## The Four Houses",
"🩷 **SM House**\nFor supporters of artists under SM Entertainment.",
"🖤 **YG House**\nFor supporters of artists under YG Entertainment.",
"💚 **JYP House**\nFor supporters of artists under JYP Entertainment.",
"💜 **HYBE House**\nFor supporters of artists across HYBE and its subsidiary labels.",
"### Unsure which house to join?",
"Visit <#1579003358390386802> to explore the groups, idols, soloists, and artists affiliated with each entertainment company. Use the directory as a reference to determine which house best represents your interests.",
"### Before You Choose",
"- You may only belong to one house at a time.\n- You will represent your house in competitions, games, community events, and house point activities.\n- Your allegiance does not restrict which artists you can support or discuss within the community.\n- Your house assignment is permanent. Should you wish to transfer to another house, you must open a support ticket for staff approval."
].join("\n\n");

function sortingPayload() {
  const row=new ActionRowBuilder<ButtonBuilder>().addComponents(...houses.map(h=>new ButtonBuilder().setCustomId("sorting:"+h.name).setLabel(h.name+" House").setEmoji(h.emoji).setStyle(ButtonStyle.Secondary)));
  return {embeds:[new EmbedBuilder().setTitle("✦ The Sorting Ceremony").setDescription(description).setColor(0x7564a5)],components:[row]};
}
// On Railway deployment, refresh the existing /sorting message only when this module changes.
// Other commands and ordinary restarts do not trigger a message edit if the saved hash matches.
export async function refreshSortingOnDeployment(guild:Guild) {
  if(!(await panel(guild.id))) { console.warn("Sorting refresh skipped: saved panel missing."); return; }
  const hash=new Bun.CryptoHasher("sha256");
  hash.update(await Bun.file(import.meta.path).text());
  const version=hash.digest("hex");
  const previous=(await db`SELECT version FROM sorting_versions WHERE guild=${guild.id}`)[0] as {version:string}|undefined;
  if(previous?.version===version) { console.log("Sorting source unchanged; no message edit."); return; }
  console.log("Sorting source changed; updating existing ceremony.");
  const updated=await refreshSortingPanel(guild);
  if(!updated) throw new Error("Sorting panel update did not complete.");
  console.log("Sorting ceremony updated:",updated.id);
  await db`INSERT INTO sorting_versions (guild,version) VALUES (${guild.id},${version}) ON CONFLICT (guild) DO UPDATE SET version=EXCLUDED.version`;
}
export async function refreshSortingPanel(guild:Guild):Promise<Message|null> {
  const p=await panel(guild.id);
  if(!p) { console.warn("No saved sorting panel; configure persistent storage and run setup."); return null; }
  const channel=await guild.channels.fetch(p.channel);
  if(!channel?.isTextBased()) throw new Error("Saved sorting channel is unavailable.");
  const msg=await channel.messages.fetch(p.message);
  if(msg.author.id!==guild.client.user.id) throw new Error("Saved sorting message is not owned by this bot.");
  await msg.edit(sortingPayload());
  if(msg.reactions.cache.size) await msg.reactions.removeAll().catch(e=>console.warn("Could not clear obsolete sorting reactions",e));
  return msg;
}
export const sortingCommand = new SlashCommandBuilder().setName("sorting").setDescription("Manage the sorting ceremony").setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
.addSubcommand(s => s.setName("setup").setDescription("Publish or update the existing sorting ceremony")
.addRoleOption(o=>o.setName("sm").setDescription("SM house role").setRequired(true))
.addRoleOption(o=>o.setName("yg").setDescription("YG house role").setRequired(true))
.addRoleOption(o=>o.setName("jyp").setDescription("JYP house role").setRequired(true))
.addRoleOption(o=>o.setName("hybe").setDescription("HYBE house role").setRequired(true)))
.addSubcommand(s=>s.setName("transfer").setDescription("Approve a house transfer after a support ticket")
.addUserOption(o=>o.setName("member").setDescription("Member requesting transfer").setRequired(true))
.addStringOption(o=>o.setName("house").setDescription("Approved house").setRequired(true).addChoices(...houses.map(h=>({name:h.name,value:h.name}))))
.addStringOption(o=>o.setName("ticket").setDescription("Support ticket reference").setRequired(true)));

function canView(channel: GuildChannel, roleIds:string[], member:GuildMember) {
  const flag=PermissionFlagsBits.ViewChannel;
  const guild=member.guild;
  const ids=new Set([...roleIds,guild.id]);
  let base=0n;
  for(const id of ids) base |= guild.roles.cache.get(id)?.permissions.bitfield ?? 0n;
  if(member.id===guild.ownerId || (base & PermissionFlagsBits.Administrator)!==0n) return true;
  const overwrites=channel.permissionOverwrites.cache;
  const everyone=overwrites.get(guild.id);
  if(everyone) base=(base & ~everyone.deny.bitfield) | everyone.allow.bitfield;
  let deny=0n,allow=0n;
  for(const id of ids) { if(id===guild.id) continue; const o=overwrites.get(id); if(o) {deny |= o.deny.bitfield; allow |= o.allow.bitfield;} }
  base=(base & ~deny) | allow;
  const personal=overwrites.get(member.id);
  if(personal) base=(base & ~personal.deny.bitfield) | personal.allow.bitfield;
  return (base & flag)!==0n;
}
async function assign(member: GuildMember, name: string, roles: Record<string,string>) {
  const role = await member.guild.roles.fetch(roles[name]);
  if (!role?.editable || role.managed) throw new Error("House role is missing or not manageable.");
  await member.guild.roles.fetch();
  const channels = await member.guild.channels.fetch();
  const beforeRoleIds = member.roles.cache.map(r=>r.id);
  const before = new Set(channels.filter(c=>!!c && canView(c,beforeRoleIds,member)).keys());
  member = await member.roles.add(role);
  const others = Object.values(roles).filter(id=>id!==role.id && member.roles.cache.has(id));
  if (others.length) member = await member.roles.remove(others);
  // Use the acknowledged role assignment rather than a potentially stale member fetch.
  const afterRoleIds = [...new Set([...beforeRoleIds.filter(id=>!Object.values(roles).includes(id)),role.id])];
  const groups = new Map<string,string[]>();
  for (const c of channels.values()) {
    if (!c || c.type===ChannelType.GuildCategory || before.has(c.id)) continue;
    // Resolve effective permissions using a member snapshot with the confirmed role IDs.
    if (!canView(c, afterRoleIds, member)) continue;
    const label = c.parent?.name || "Other channels";
    const list = groups.get(label) || []; list.push("<#"+c.id+">"); groups.set(label,list);
  }
  return [...groups].map(([label,items])=>"**"+label+"**\n"+items.join("\n"));
}
export async function handleSorting(i:ChatInputCommandInteraction) {
  if (!i.inGuild() || i.guildId!==environment.guildId || !i.memberPermissions?.has(PermissionFlagsBits.Administrator)) return;
  await i.deferReply({flags:64});
  try {
    if (i.options.getSubcommand()==="setup") {
      if (!i.channel?.isSendable()) throw new Error("Use a sendable server channel.");
      const roles:Record<string,string>={};
      for(const h of houses) {
        const role=await i.guild!.roles.fetch(i.options.getRole(h.name.toLowerCase(),true).id);
        if(!role?.editable || role.managed || role.id===i.guildId || role.permissions.has(PermissionFlagsBits.Administrator)) throw new Error("Choose manageable non-administrator house roles.");
        roles[h.name]=role.id;
      }
      if(new Set(Object.values(roles)).size!==4) throw new Error("Choose four distinct roles.");
      const old=await panel(i.guildId);
      if(old && JSON.stringify(JSON.parse(old.roles))!==JSON.stringify(roles)) throw new Error("Existing house role mapping cannot be changed by setup.");
      const msg=old ? await refreshSortingPanel(i.guild!) : await i.channel.send(sortingPayload());
      if(!msg) throw new Error("Existing ceremony could not be found.");
      await db`INSERT INTO sorting (guild,channel,message,roles) VALUES (${i.guildId},${msg.channelId},${msg.id},${JSON.stringify(roles)}) ON CONFLICT (guild) DO UPDATE SET channel=EXCLUDED.channel,message=EXCLUDED.message,roles=EXCLUDED.roles`;
      await i.editReply(old?"Existing sorting ceremony updated.":"Sorting ceremony published.");
    } else {
      const p=await panel(i.guildId); if(!p) throw new Error("Set up sorting first.");
      const member=await i.guild!.members.fetch({user:i.options.getUser("member",true).id,force:true});
      const name=i.options.getString("house",true);
      const key=i.guildId+":"+member.id;
      if(locks.has(key)) throw new Error("A house assignment is already in progress.");
      locks.add(key);
      try { await assign(member,name,JSON.parse(p.roles)); } finally { locks.delete(key); }
      await i.editReply("Transferred "+member.user.tag+" to "+name+" House. Ticket: "+i.options.getString("ticket",true));
    }
  } catch(e) { console.error(e); await i.editReply("Sorting failed: "+(e instanceof Error?e.message:String(e))); }
}
export async function onHouseButton(i:ButtonInteraction) {
  if(!i.customId.startsWith("sorting:")) return;
  await i.deferReply({flags:MessageFlags.Ephemeral});
  const guild=i.guild;
  const p=await panel(environment.guildId);
  const h=houses.find(h=>i.customId==="sorting:"+h.name);
  if(!guild || guild.id!==environment.guildId || !p || p.message!==i.message.id || p.channel!==i.channelId || !h) {
    await i.editReply("This sorting ceremony is inactive. Please use the latest ceremony or contact staff.");
    return;
  }
  const key=guild.id+":"+i.user.id;
  if(locks.has(key)) { await i.editReply("Your house assignment is already in progress."); return; }
  locks.add(key);
  try {
    const member=await guild.members.fetch({user:i.user.id,force:true});
    const roles:Record<string,string>=JSON.parse(p.roles);
    const held=houses.filter(h=>member.roles.cache.has(roles[h.name]));
    if(held.length) {
      await i.editReply(held.length===1 && held[0].name===h.name ? "You already belong to "+h.name+" House." : "Your house selection is locked. Open a support ticket to request a transfer.");
      return;
    }
    const groups=await assign(member,h.name,roles);
    await i.editReply({embeds:[new EmbedBuilder().setTitle(h.emoji+" Welcome to "+h.name+" House!").setColor(h.color).setDescription("You have officially been sorted into <@&"+roles[h.name]+">.\n\n"+(groups.length?"You now have access to the following categories and channels:":"No additional channels were unlocked."))],allowedMentions:{parse:[]}});
    for(const group of groups) {
      const lines=group.split("\n"); const heading=lines.shift()!;
      let chunk=heading;
      for(const line of lines) {
        if(chunk.length+line.length+1>1900) { await i.followUp({content:chunk,flags:MessageFlags.Ephemeral,allowedMentions:{parse:[]}}); chunk=heading; }
        chunk+="\n"+line;
      }
      await i.followUp({content:chunk,flags:MessageFlags.Ephemeral,allowedMentions:{parse:[]}});
    }
  } catch(e) {
    console.error("Sorting button failed",e);
    await i.editReply("Could not complete the sorting request. Please check your current roles or contact staff.").catch(console.error);
  } finally { locks.delete(key); }
}
