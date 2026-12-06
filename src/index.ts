import { Client, GatewayIntentBits, Events, Partials } from "discord.js";
import { environment } from "./config/environment";
import { onReady } from "./events/ready";
import { onInteraction } from "./events/interaction";
import { onHouseReaction, restoreHouse } from "./commands/sorting";
const client = new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers,GatewayIntentBits.GuildMessageReactions],partials:[Partials.Message,Partials.Channel,Partials.Reaction,Partials.User]});
client.once(Events.ClientReady, c => { void onReady(c).catch(error => { console.error(error); client.destroy(); process.exitCode = 1; }); });
client.on(Events.InteractionCreate, i => { void onInteraction(i).catch(console.error); });
client.on(Events.MessageReactionAdd,(r,u)=>{void onHouseReaction(r,u).catch(console.error);});
client.on(Events.GuildMemberAdd,m=>{void restoreHouse(m).catch(console.error);});
await client.login(environment.token);

// Railway deployment entry point.
