import { type Client } from "discord.js";
import { environment } from "../config/environment";
import { sortingCommand, refreshSortingOnDeployment } from "../commands/sorting";
export async function onReady(client: Client<true>) {
  await client.application.commands.set([]);
  const guild = await client.guilds.fetch(environment.guildId);
  await guild.commands.set([sortingCommand.toJSON()]);
  await refreshSortingOnDeployment(guild).catch(e=>console.error("Sorting panel refresh failed",e));
  console.log("Sorting command registered in " + guild.name);
}
