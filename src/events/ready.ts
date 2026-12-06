import { type Client, type Guild } from "discord.js";
import { serverCommand } from "../commands/server";
const commands = [serverCommand.data.toJSON()];
export async function registerGuild(guild: Guild) {
  await guild.commands.set(commands);
  console.log("Server command registered in " + guild.name);
}
export async function onReady(client: Client<true>) {
  await client.application.commands.set([]);
  for (const guild of client.guilds.cache.values()) await registerGuild(guild);
  console.log("Ready in " + client.guilds.cache.size + " server(s)");
}
