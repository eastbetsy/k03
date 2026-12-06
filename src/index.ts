import { Client, GatewayIntentBits, Events } from "discord.js";
import { environment } from "./config/environment";
import { onReady } from "./events/ready";
import { onInteraction } from "./events/interaction";
const client = new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers]});
client.once(Events.ClientReady, c => { void onReady(c).catch(error => { console.error(error); client.destroy(); process.exitCode = 1; }); });
client.on(Events.InteractionCreate, i => { void onInteraction(i).catch(console.error); });
await client.login(environment.token);

// Railway deployment entry point.
