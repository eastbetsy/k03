import { type Client } from "discord.js";
import { backlogCommand } from "../commands/backlog";

export async function onReady(client: Client<true>) {
  await client.application.commands.create(backlogCommand.toJSON());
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
