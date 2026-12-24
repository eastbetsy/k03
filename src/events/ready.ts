import { type Client } from "discord.js";

export async function onReady(client: Client<true>) {
  const retired = new Set(["sorting", "staffapp"]);
  const global = await client.application.commands.fetch();
  for (const command of global.values()) {
    if (retired.has(command.name)) await command.delete();
  }
  for (const guild of client.guilds.cache.values()) {
    try {
      const commands = await guild.commands.fetch();
      for (const command of commands.values()) {
        if (retired.has(command.name)) await command.delete();
      }
    } catch (error) {
      console.error("Legacy command cleanup failed", guild.id, error);
    }
  }
  console.log("Ready as " + client.user.tag);
}
