import { type Client } from "discord.js";
import { environment } from "../config/environment";
import { serverCommand } from "../commands/server";
export async function onReady(client: Client<true>) {
  await client.application.commands.set([]);
  const guild = await client.guilds.fetch(environment.guildId);
  await guild.commands.set([serverCommand.data.toJSON()]);
  console.log("Server command registered in " + guild.name);
}
