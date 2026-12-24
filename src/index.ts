import { Client, GatewayIntentBits, Events } from "discord.js";
import { environment } from "./config/environment";
import { onReady } from "./events/ready";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, c => {
  void onReady(c).catch(error => {
    console.error(error);
    client.destroy();
    process.exitCode = 1;
  });
});
await client.login(environment.token);
