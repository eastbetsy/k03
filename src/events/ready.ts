import { type Client } from "discord.js";
import { environment } from "../config/environment";
import { sortingCommand, refreshSortingOnDeployment } from "../commands/sorting";
import { publishRules } from "../commands/rules";
import { type Guild, PermissionFlagsBits as P } from "discord.js";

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
    await guild.roles.create({ ...definition, reason: "Staff role setup" });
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
