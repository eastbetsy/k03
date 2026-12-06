import { SQL } from "bun";
import { staffCommand, refreshStaffPanel, refreshOpenApplications } from "../commands/staff";
import { type Client } from "discord.js";
import { environment } from "../config/environment";
import { sortingCommand, refreshSortingOnDeployment } from "../commands/sorting";
import { publishRules } from "../commands/rules";
import { type Guild, ChannelType, PermissionFlagsBits as P } from "discord.js";

async function createStaffRoles(guild: Guild) {
  const moderation = [P.ManageMessages, P.ManageThreads, P.ModerateMembers];
  const seniorModeration = [...moderation, P.KickMembers, P.BanMembers];
  const definitions = [
    { name: "Headmaster", permissions: [P.Administrator] },
    { name: "Deputy Headmaster", permissions: [P.Administrator] },
    { name: "High Council", permissions: [...seniorModeration, P.ManageChannels, P.ManageRoles, P.ViewAuditLog] },
    { name: "Head Prefect", permissions: seniorModeration },
    { name: "Prefect", permissions: moderation },
    { name: "Head of House", permissions: [] },
    { name: "Gamekeeper", permissions: [P.CreateEvents, P.ManageEvents] },
    { name: "Keeper", permissions: [P.EmbedLinks, P.AttachFiles] },
    { name: "Apprentice", permissions: [] },
  ];
  const roles = await guild.roles.fetch();
  // Create missing staff roles from lowest to highest; preserve existing roles and assignments.
  for (const definition of [...definitions].reverse()) {
    if (roles.some(role => role.name.toLowerCase() === definition.name.toLowerCase())) continue;
    if (definition.name === "Gamekeeper") {
      const old = roles.find(role => role.name.toLowerCase() === "gameskeeper");
      if (old) {
        await old.edit({ name: definition.name, permissions: definition.permissions, reason: "Staff role setup" });
        continue;
      }
    }
    await guild.roles.create({ ...definition, hoist: true, reason: "Staff role setup" });
  }
  const current = await guild.roles.fetch();
  const staff = definitions.map(d => current.find(role => role.name.toLowerCase() === d.name.toLowerCase()));
  if (staff.some(role => !role || !role.editable)) throw new Error("Staff roles missing or above bot hierarchy");
  const ordered = staff.map(role => role!);
  const migrationDb = new SQL(Bun.env.DATABASE_URL!);
  try {
    await migrationDb`CREATE TABLE IF NOT EXISTS server_setup_migrations (id TEXT PRIMARY KEY)`;
    await migrationDb.begin(async tx => {
      const [run] = await tx`INSERT INTO server_setup_migrations (id) VALUES ('staff-role-order-verified-20261206') ON CONFLICT DO NOTHING RETURNING id`;
      if (!run) return;
      const bot = await guild.members.fetchMe();
      const anchor = bot.roles.highest.position - 1;
      for (const role of [...ordered].reverse()) {
        const fresh = await guild.roles.fetch(role.id, {force:true});
        if (!fresh) throw new Error("Missing staff role: " + role.name);
        await fresh.setPosition(anchor, {reason:"One-time staff hierarchy correction"});
      }
      const verified = await guild.roles.fetch();
      const actual = [...verified.values()].filter(role=>role.id!==guild.id && role.comparePositionTo(bot.roles.highest)<0).sort((a,b)=>b.comparePositionTo(a)).slice(0,ordered.length);
      if (actual.some((role,i)=>role.id!==ordered[i].id) || actual.length!==ordered.length) throw new Error("Discord staff hierarchy verification failed");
    });
  } finally { await migrationDb.close(); }
  for (const role of ordered) if (!role.hoist) await role.setHoist(true,"Display staff roles separately");

  const council = current.find(role=>role.name.toLowerCase()==="house council") ??
    await guild.roles.create({name:"House Council",permissions:[],hoist:false,reason:"Shared staff access"});
  if (!council.editable) throw new Error("House Council role is above bot hierarchy");
  if (council.hoist) await council.setHoist(false);
  const staffIds = new Set(ordered.map(role=>role.id));
  const syncMember = async (member: import("discord.js").GuildMember) => {
    const isStaff = member.roles.cache.some(role=>staffIds.has(role.id));
    if (isStaff && !member.roles.cache.has(council.id)) await member.roles.add(council.id,"Staff access synchronization");
    else if (!isStaff && member.roles.cache.has(council.id)) await member.roles.remove(council.id,"Staff access synchronization");
  };
  const members = await guild.members.fetch();
  for (const member of members.values()) await syncMember(member);
  guild.client.on("guildMemberUpdate", (_old,member)=>{
    if(member.guild.id===guild.id) void syncMember(member).catch(console.error);
  });
  guild.client.on("guildMemberAdd", member=>{
    if(member.guild.id===guild.id) void syncMember(member).catch(console.error);
  });

  const channels = await guild.channels.fetch();
  const base = [
    { id: guild.id, deny: [P.ViewChannel] },
    { id: guild.members.me!.id, allow: [P.ViewChannel,P.SendMessages,P.ManageChannels,P.ManageRoles] },
  ];
  const access = (id:string)=>({id,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory]});
  const overwrites = [...base,access(council.id)];
  let category = channels.find(c=>c?.type===ChannelType.GuildCategory && c.name.toLowerCase()==="staff");
  if (!category) category = await guild.channels.create({name:"Staff",type:ChannelType.GuildCategory,permissionOverwrites:overwrites});
  else await category.permissionOverwrites.set(overwrites);
  const general = ["staff-chat","staff-announcements","staff-planning"];
  const hierarchy = [
    {name:"trainees",overwrites},
    {name:"moderators",overwrites:[...base,...ordered.slice(0,5).map(role=>access(role.id))]},
    {name:"senior-moderators",overwrites:[...base,...ordered.slice(0,4).map(role=>access(role.id))]},
    {name:"admins",overwrites:[...base,...ordered.slice(0,3).map(role=>access(role.id))]},
    {name:"leadership",overwrites:[...base,...ordered.slice(0,2).map(role=>access(role.id))]},
  ];
  for (const config of [...general.map(name=>({name,overwrites})),...hierarchy]) {
    const existing = channels.find(c=>c?.parentId===category!.id && c.name===config.name && c.type===ChannelType.GuildText);
    if (!existing) await guild.channels.create({name:config.name,type:ChannelType.GuildText,parent:category.id,permissionOverwrites:config.overwrites});
    else await existing.permissionOverwrites.set(config.overwrites);
  }
  const obsolete = new Set(ordered.map(role=>role.name.toLowerCase().replace(/ /g,"-")));
  obsolete.add("moderation");
  for (const channel of channels.values()) {
    if (channel?.parentId===category.id && channel.type===ChannelType.GuildText && obsolete.has(channel.name)) {
      await channel.delete("Replace individual staff channels with hierarchy-based channels");
    }
  }
}

export async function onReady(client: Client<true>) {
  await client.application.commands.set([]);
  const guild = await client.guilds.fetch(environment.guildId);
  await guild.commands.set([sortingCommand.toJSON(), staffCommand.toJSON()]);
  await refreshSortingOnDeployment(guild).catch(e=>console.error("Sorting panel refresh failed",e));
  await createStaffRoles(guild).catch(e=>console.error("Staff role setup failed",e));
  await refreshOpenApplications(guild).catch(e=>console.error("Open application refresh failed",e));
  await refreshStaffPanel(guild).catch(e=>console.error("Staff panel refresh failed",e));
  await publishRules(guild).catch(e=>console.error("Rules publication failed",e));
  console.log("Sorting command registered in " + guild.name);
}
