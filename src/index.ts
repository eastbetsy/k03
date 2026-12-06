import { Client, GatewayIntentBits, Events, Partials } from "discord.js";
import { environment } from "./config/environment";
import { onReady } from "./events/ready";
import { onInteraction } from "./events/interaction";
import { handleApplicationMessage } from "./commands/staff";
const client = new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers,GatewayIntentBits.DirectMessages],partials:[Partials.Channel]});
client.once(Events.ClientReady, c => { void onReady(c).catch(error => { console.error(error); client.destroy(); process.exitCode = 1; }); });
client.on(Events.InteractionCreate, i => { void onInteraction(i).catch(console.error); });
client.on(Events.MessageCreate,m=>{void handleApplicationMessage(m).catch(console.error);});
await client.login(environment.token);

// Railway deployment entry point.
