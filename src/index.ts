import { Client, GatewayIntentBits, Events } from "discord.js";
import { environment } from "./config/environment";
import { handleEvents, handleEventsPage, recordAndRefreshEvent, refreshEventTables } from "./commands/events";
import { onReady } from "./events/ready";
import { handleBacklog, handleBacklogView } from "./commands/backlog";
import { handleConfig, handleSuggestions, handleSuggestionCategory, handleSuggestionForm, handleSuggestionReview, handleTimeRequest, handleTimeEventSelect } from "./commands/suggestions";

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildScheduledEvents] });
client.once(Events.ClientReady, c => {
  void onReady(c).catch(error => {
    console.error(error);
    client.destroy();
    process.exitCode = 1;
  });
});
client.on(Events.InteractionCreate, interaction => {
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === "events") void handleEvents(interaction).catch(console.error);
    if (interaction.commandName === "backlog") void handleBacklog(interaction).catch(console.error);
    if (interaction.commandName === "suggestions") void handleSuggestions(interaction).catch(console.error);
    if (interaction.commandName === "config") void handleConfig(interaction).catch(console.error);
  } else if (interaction.isButton() && interaction.customId.startsWith("events-page:")) {
    void handleEventsPage(interaction).catch(console.error);
  } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith("time-request:select:")) {
    void handleTimeEventSelect(interaction).catch(console.error);
  } else if ((interaction.isModalSubmit() && interaction.customId.startsWith("time-request:submit:")) || (interaction.isButton() && interaction.customId.startsWith("time-request:close:"))) {
    void handleTimeRequest(interaction).catch(console.error);
  } else if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith("backlog-view:")) {
    void handleBacklogView(interaction).catch(console.error);
  } else if (interaction.isButton() && interaction.customId.startsWith("backlog-category:")) {
    void handleSuggestionCategory(interaction).catch(console.error);
  } else if (interaction.isModalSubmit() && interaction.customId.startsWith("backlog-suggest:")) {
    void handleSuggestionForm(interaction).catch(console.error);
  } else if (interaction.isButton() && interaction.customId.startsWith("backlog-review:")) {
    void handleSuggestionReview(interaction).catch(console.error);
  }
});
client.on(Events.GuildScheduledEventCreate, event => { void recordAndRefreshEvent(event).catch(console.error); });
client.on(Events.GuildScheduledEventUpdate, (_old, event) => { void recordAndRefreshEvent(event).catch(console.error); });
client.on(Events.GuildScheduledEventDelete, event => { void recordAndRefreshEvent(event, true).catch(console.error); });
client.once(Events.ClientReady, c => {
  for (const guild of c.guilds.cache.values()) void refreshEventTables(guild).catch(console.error);
});
client.on(Events.GuildCreate, guild => { void refreshEventTables(guild).catch(console.error); });
await client.login(environment.token);
