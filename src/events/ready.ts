import { type Client } from "discord.js";
import { eventsCommand } from "../commands/events";
import { backlogCommand } from "../commands/backlog";
import { suggestionsCommand, configCommand } from "../commands/suggestions";

export async function onReady(client: Client<true>) {
  for (const command of [backlogCommand, suggestionsCommand, configCommand, eventsCommand]) {
    await client.application.commands.create(command.toJSON());
  }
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
