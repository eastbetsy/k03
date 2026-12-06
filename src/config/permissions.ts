import { PermissionFlagsBits } from "discord.js";
export const permissions = {
  resetRequired: PermissionFlagsBits.Administrator,
  everyoneBaseline: 0n,
  setupAllow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
  setupDeny: [PermissionFlagsBits.SendMessages],
};
