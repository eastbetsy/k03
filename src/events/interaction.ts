import { type Interaction } from "discord.js";
import { serverCommand } from "../commands/server";
export async function onInteraction(i: Interaction) {
  if (!i.isChatInputCommand() || i.commandName !== serverCommand.data.name) return;
  if (i.options.getSubcommand() === "reset") await serverCommand.handlers.reset(i);
}
