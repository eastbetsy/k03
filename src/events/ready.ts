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
  const positions = ordered.map(role => role.position).sort((a,b)=>b-a);
  if (ordered.some((role,i)=>role.position!==positions[i])) {
    await guild.roles.setPositions(ordered.map((role,i)=>({role:role.id,position:positions[i]})));
  }
  for (const role of ordered) if (!role.hoist) await role.setHoist(true,"Display staff roles separately");

  const channels = await guild.channels.fetch();
  const overwrites = [
    { id: guild.id, deny: [P.ViewChannel] },
    ...ordered.map(role=>({id:role.id,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.Connect,P.Speak]})),
    { id: guild.members.me!.id, allow: [P.ViewChannel,P.SendMessages,P.ManageChannels,P.ManageRoles] },
  ];
  let category = channels.find(c=>c?.type===ChannelType.GuildCategory && c.name.toLowerCase()==="staff");
  if (!category) category = await guild.channels.create({name:"Staff",type:ChannelType.GuildCategory,permissionOverwrites:overwrites});
  else await category.permissionOverwrites.set(overwrites);
  for (const name of ["staff-chat","staff-announcements","moderation","staff-planning"]) {
    const existing = channels.find(c=>c?.parentId===category!.id && c.name===name && c.type===ChannelType.GuildText);
    if (!existing) await guild.channels.create({name,type:ChannelType.GuildText,parent:category.id,permissionOverwrites:overwrites});
    else await existing.lockPermissions();
  }
}

export async function onReady(client: Client<true>) {
  await client.application.commands.set([]);
  const guild = await client.guilds.fetch(environment.guildId);
  await guild.commands.set([sortingCommand.toJSON()]);
  await refreshSortingOnDeployment(guild).catch(e=>console.error("Sorting panel refresh failed",e));
  await createStaffRoles(guild).catch(e=>console.error("Staff role setup failed",e));
  await publishRules(guild).catch(e=>console.error("Rules publication failed",e));
  console.log("Sorting command registered in " + guild.name);
}
