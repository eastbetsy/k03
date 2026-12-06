import { SlashCommandBuilder } from "discord.js";
import { reset } from "./reset";
export const serverCommand = {
  data: new SlashCommandBuilder().setName("server").setDescription("Server management").setDefaultMemberPermissions(0).addSubcommand(s => s.setName("reset").setDescription("Reset server channels, roles and Community settings")),
  handlers: { reset },
};
