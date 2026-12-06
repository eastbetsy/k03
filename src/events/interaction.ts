import { type Interaction } from "discord.js";
import { handleSorting } from "../commands/sorting";
export async function onInteraction(i: Interaction) {
  if (i.isChatInputCommand() && i.commandName === "sorting") await handleSorting(i);
}
