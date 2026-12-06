import { Database } from "bun:sqlite";
import { ChannelType, EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction, type GuildMember, type MessageReaction, type PartialMessageReaction, type User, type PartialUser } from "discord.js";
import { environment } from "../config/environment";

const houses = [
  { name: "SM", emoji: "🩷", color: 0xff8db5 },
  { name: "YG", emoji: "🖤", color: 0x222222 },
  { name: "JYP", emoji: "💚", color: 0x39b86b },
  { name: "HYBE", emoji: "💜", color: 0x9364d9 },
] as const;
const db = new Database(Bun.env.SORTING_DB_PATH || "sorting.sqlite", { create: true });
db.run("CREATE TABLE IF NOT EXISTS sorting (guild TEXT PRIMARY KEY, channel TEXT NOT NULL, message TEXT NOT NULL, roles TEXT NOT NULL)");
db.run("CREATE TABLE IF NOT EXISTS membership (guild TEXT NOT NULL, user TEXT NOT NULL, house TEXT NOT NULL, PRIMARY KEY(guild,user))");
type Panel = { channel: string; message: string; roles: string };
const panel = (guild: string) => db.query<Panel, [string]>("SELECT channel,message,roles FROM sorting WHERE guild=?").get(guild);
const membership = (guild: string, user: string) => db.query<{house:string}, [string,string]>("SELECT house FROM membership WHERE guild=? AND user=?").get(guild,user);
const save = (guild:string,user:string,house:string) => db.run("INSERT INTO membership VALUES (?,?,?) ON CONFLICT(guild,user) DO UPDATE SET house=excluded.house",[guild,user,house]);
const locks = new Set<string>();
const description = [
"Welcome, trainee! Before beginning your journey, you must pledge your allegiance to one of our four houses.",
"Your house should represent the entertainment company whose groups, idols, soloists, and artists you listen to, follow, and support the most. Consider your ultimate biases, favorite discographies, and the artists whose comebacks, releases, and activities you find yourself anticipating most often.",
"If you support artists across multiple companies, choose the house you feel most connected to overall.",
"## The Four Houses",
"🩷 **House SM**\nFor supporters of artists under SM Entertainment.",
"🖤 **House YG**\nFor supporters of artists under YG Entertainment.",
"💚 **House JYP**\nFor supporters of artists under JYP Entertainment.",
"💜 **House HYBE**\nFor supporters of artists across HYBE and its subsidiary labels.",
"### Unsure which house to join?",
"Visit <#1579003358390386802> to explore the groups, idols, soloists, and artists affiliated with each entertainment company. Use the directory as a reference to determine which house best represents your interests.",
"### Before You Choose",
"- You may only belong to one house at a time.\n- You will represent your house in competitions, games, community events, and house point activities.\n- Your allegiance does not restrict which artists you can support or discuss within the community.\n- Your house assignment is permanent. Should you wish to transfer to another house, you must open a support ticket for staff approval.\n- Removing your reaction will not revoke your house membership."
].join("\n\n");

export const sortingCommand = new SlashCommandBuilder().setName("sorting").setDescription("Manage the sorting ceremony").setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
.addSubcommand(s => s.setName("setup").setDescription("Publish the sorting ceremony in this channel")
.addRoleOption(o=>o.setName("sm").setDescription("SM house role").setRequired(true))
.addRoleOption(o=>o.setName("yg").setDescription("YG house role").setRequired(true))
.addRoleOption(o=>o.setName("jyp").setDescription("JYP house role").setRequired(true))
.addRoleOption(o=>o.setName("hybe").setDescription("HYBE house role").setRequired(true)))
.addSubcommand(s=>s.setName("transfer").setDescription("Approve a house transfer after a support ticket")
.addUserOption(o=>o.setName("member").setDescription("Member requesting transfer").setRequired(true))
.addStringOption(o=>o.setName("house").setDescription("Approved house").setRequired(true).addChoices(...houses.map(h=>({name:h.name,value:h.name}))))
.addStringOption(o=>o.setName("ticket").setDescription("Support ticket reference").setRequired(true)));

async function assign(member: GuildMember, name: string, roles: Record<string,string>) {
  const role = await member.guild.roles.fetch(roles[name]);
  if (!role?.editable || role.managed) throw new Error("House role is missing or not manageable.");
  const channels = await member.guild.channels.fetch();
  const before = new Set(channels.filter(c=>!!c?.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)).keys());
  await member.roles.add(role);
  const others = Object.values(roles).filter(id=>id!==role.id && member.roles.cache.has(id));
  if (others.length) await member.roles.remove(others);
  save(member.guild.id,member.id,name);
  member = await member.guild.members.fetch({user:member.id,force:true});
  const groups = new Map<string,string[]>();
  for (const c of channels.values()) {
    if (!c || c.type===ChannelType.GuildCategory || before.has(c.id) || !c.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)) continue;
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
      const old=panel(i.guildId);
      if(old && JSON.stringify(JSON.parse(old.roles))!==JSON.stringify(roles)) throw new Error("Existing house role mapping cannot be changed by setup.");
      const msg=await i.channel.send({embeds:[new EmbedBuilder().setTitle("✦ The Sorting Ceremony").setDescription(description).setColor(0x7564a5)]});
      try { for(const h of houses) await msg.react(h.emoji); } catch(e) { await msg.delete().catch(()=>{}); throw e; }
      db.run("INSERT OR REPLACE INTO sorting VALUES (?,?,?,?)",[i.guildId,i.channelId,msg.id,JSON.stringify(roles)]);
      await i.editReply("Sorting ceremony published. Only the latest panel accepts selections.");
    } else {
      const p=panel(i.guildId); if(!p) throw new Error("Set up sorting first.");
      const member=await i.guild!.members.fetch(i.options.getUser("member",true).id);
      const name=i.options.getString("house",true);
      const key=i.guildId+":"+member.id;
      if(locks.has(key)) throw new Error("A house assignment is already in progress.");
      locks.add(key);
      try { await assign(member,name,JSON.parse(p.roles)); } finally { locks.delete(key); }
      await i.editReply("Transferred "+member.user.tag+" to House "+name+". Ticket: "+i.options.getString("ticket",true));
    }
  } catch(e) { console.error(e); await i.editReply("Sorting failed: "+(e instanceof Error?e.message:String(e))); }
}
export async function onHouseReaction(reaction:MessageReaction|PartialMessageReaction,user:User|PartialUser) {
  if(user.bot) return;
  const p=panel(environment.guildId);
  if(!p) { console.warn("Sorting panel not configured; run /sorting setup and check persistent database storage."); return; }
  if(p.message!==reaction.message.id || p.channel!==reaction.message.channelId) return;
  if(reaction.partial) reaction=await reaction.fetch();
  const message=reaction.message.partial ? await reaction.message.fetch() : reaction.message;
  const guild=message.guild ?? await message.client.guilds.fetch(environment.guildId);
  if(guild.id!==environment.guildId) return;
  const h=houses.find(h=>h.emoji===reaction.emoji.name); if(!h) return;
  const key=guild.id+":"+user.id; if(locks.has(key)) return;
  locks.add(key);
  try {
    const member=await guild.members.fetch({user:user.id,force:true});
    if(member.user.bot) return;
    const roles:Record<string,string>=JSON.parse(p.roles);
    const held=houses.filter(h=>member.roles.cache.has(roles[h.name]));
    if(held.length) {
      if(held.length===1) save(guild.id,user.id,held[0].name);
      const current=held[0]?.name;
      if(current!==h.name || held.length>1) await member.send({content:"Your house selection is locked. Open a support ticket to request a transfer."}).catch(e=>console.warn("Could not DM house selection notice",e));
      return;
    }
    const groups=await assign(member,h.name,roles);
    let delivered=false;
    try {
    await member.send({content:"<@"+user.id+">",allowedMentions:{users:[user.id]},embeds:[new EmbedBuilder().setTitle(h.emoji+" Welcome to House "+h.name+"!").setColor(h.color).setDescription("You have officially been sorted into <@&"+roles[h.name]+">.\n\n"+(groups.length?"You now have access to the following categories and channels:":"No additional channels were unlocked."))]});
    for(const group of groups) {
      const lines=group.split("\n"); const heading=lines.shift()!;
      let chunk=heading;
      for(const line of lines) { if(chunk.length+line.length+1>1900){await member.send({content:chunk,allowedMentions:{parse:[]}});chunk=heading;} chunk+="\n"+line; }
      await member.send({content:chunk,allowedMentions:{parse:[]}});
    }
      delivered=true;
    } catch(e) { console.warn("Could not DM house confirmation",e); }
    const channel=message.channel;
    if(channel.isSendable()) await channel.send({content:"<@"+user.id+">, "+(delivered?"your house assignment is complete. Your confirmation has been sent via DM.":"your house assignment is complete, but I could not deliver the full confirmation via DM. Please check your DM settings."),allowedMentions:{users:[user.id]}}).catch(e=>console.warn("Could not post DM delivery status",e));
  } catch(e) {
    console.error("Sorting reaction failed",e);
    const channel=message.channel;
    if(channel.isSendable()) await channel.send({content:"<@"+user.id+">, I could not complete the sorting request. Please contact staff.",allowedMentions:{users:[user.id]}}).catch(console.error);
  } finally { locks.delete(key); }
}
export async function restoreHouse(member:GuildMember) {
  if(member.guild.id!==environment.guildId || member.user.bot) return;
  const p=panel(member.guild.id), m=membership(member.guild.id,member.id);
  if(p && m) {
    const roles:Record<string,string>=JSON.parse(p.roles);
    const held=houses.filter(h=>member.roles.cache.has(roles[h.name]));
    if(held.length===1) save(member.guild.id,member.id,held[0].name);
    else if(!held.length) db.run("DELETE FROM membership WHERE guild=? AND user=?",[member.guild.id,member.id]);
  }
}
