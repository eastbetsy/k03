import { Client, GatewayIntentBits, Events } from "discord.js";
import { environment } from "./config/environment";
import { onReady } from "./events/ready";
import { handleBacklog } from "./commands/backlog";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, c => {
  void onReady(c).catch(error => {
    console.error(error);
    client.destroy();
    process.exitCode = 1;
  });
});
client.on(Events.InteractionCreate, interaction => {
  if (interaction.isChatInputCommand() && interaction.commandName === "backlog") {
    void handleBacklog(interaction).catch(console.error);
  }
});
await client.login(environment.token);
