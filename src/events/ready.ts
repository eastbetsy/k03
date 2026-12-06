import { type Client } from "discord.js";
import { serverCommand } from "../commands/server";
export async function onReady(client: Client<true>) {
  await client.application.commands.create(serverCommand.data.toJSON());
  console.log("Server command registered");
}
