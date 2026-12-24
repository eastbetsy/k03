import { type Client } from "discord.js";
import { sortingCommand } from "../commands/sorting";

export async function onReady(client: Client<true>) {
  await client.application.commands.set([sortingCommand.toJSON()]);
  for (const guild of client.guilds.cache.values()) {
    try {
      const commands = await guild.commands.fetch();
      for (const command of commands.values()) {
        if (command.name === "staffapp" || command.name === "sorting") await command.delete();
      }
    } catch (error) {
      console.error("Legacy guild command cleanup failed", guild.id, error);
    }
  }
  console.log("Global sorting command registered for " + client.user.tag);
}
