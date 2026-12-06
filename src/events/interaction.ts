import { handleStaff } from "../commands/staff";
import { type Interaction } from "discord.js";
import { handleSorting, onHouseButton } from "../commands/sorting";
export async function onInteraction(i: Interaction) {
  if ((i.isChatInputCommand() && i.commandName === "staffapp") || ((i.isButton() || i.isStringSelectMenu() || i.isModalSubmit()) && i.customId.startsWith("staff:"))) { await handleStaff(i); return; }
  if (i.isButton() && i.customId.startsWith("sorting:")) { await onHouseButton(i); return; }
  if (i.isChatInputCommand() && i.commandName === "sorting") await handleSorting(i);
}
