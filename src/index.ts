import { Client, GatewayIntentBits, Events, SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags, GuildFeature, ButtonBuilder, ButtonStyle, ActionRowBuilder } from "discord.js";
const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;
if (!token || !guildId) throw new Error("Missing Discord environment variables");
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const command = new SlashCommandBuilder().setName("server").setDescription("Server management").setDefaultMemberPermissions(0).addSubcommand(s => s.setName("reset").setDescription("Reset server channels, roles and Community settings"));
let busy = false;
client.once(Events.ClientReady, async c => {
  const guild = await c.guilds.fetch(guildId);
  await guild.commands.create(command.toJSON());
  console.log("Reset command registered");
});
client.on(Events.InteractionCreate, async i => {
  if (!i.isChatInputCommand() || i.commandName !== "server" || i.options.getSubcommand() !== "reset") return;
  const g = i.guild;
  if (!g || g.id !== guildId || i.user.id !== g.ownerId) {
    await i.reply({content:"Server owner only.",flags:MessageFlags.Ephemeral}); return;
  }
  if (busy) { await i.reply({content:"A reset is already pending.",flags:MessageFlags.Ephemeral}); return; }
  busy = true;
  try {
    await i.deferReply({flags:MessageFlags.Ephemeral});
    const me = await g.members.fetchMe();
    if (!me.permissions.has(PermissionFlagsBits.Administrator)) throw new Error("Bot requires Administrator for this reset.");
    const channels = await g.channels.fetch();
    const roles = await g.roles.fetch();
    const targets = roles.filter(r => r.id !== g.id && !r.managed);
    if (targets.some(r => !r.editable)) throw new Error("Move the bot role above all removable roles first.");
    const button = new ButtonBuilder().setCustomId("reset:"+i.id).setLabel("Permanently reset").setStyle(ButtonStyle.Danger);
    const msg = await i.editReply({content:`Delete ${channels.size} channels and ${targets.size} roles, disable Community and reset permissions? Messages cannot be recovered. Confirm within 60 seconds.`,components:[new ActionRowBuilder<ButtonBuilder>().addComponents(button)]});
    const click = await msg.awaitMessageComponent({filter:b => b.isButton() && b.user.id === g.ownerId && b.customId === "reset:"+i.id,time:60000}).catch(()=>null);
    if (!click) { await i.editReply({content:"Reset cancelled.",components:[]}); return; }
    await click.update({content:"Reset running. Results will appear in #bot-setup.",components:[]});
    await g.fetch();
    if (i.user.id !== g.ownerId) throw new Error("Ownership changed.");
    const freshRoles = await g.roles.fetch();
    const freshChannels = await g.channels.fetch();
    if (freshRoles.filter(r=>r.id!==g.id&&!r.managed).some(r=>!targets.has(r.id)||!r.editable) || freshChannels.some(c=>!channels.has(c.id))) throw new Error("Server changed; run reset again.");
    if (g.features.includes(GuildFeature.Community)) {
      const onboarding = await g.fetchOnboarding();
      if (onboarding.enabled) await g.editOnboarding({enabled:false});
      await g.disableCommunity("Owner requested reset");
    }
    const setup = await g.channels.create({name:"bot-setup",type:ChannelType.GuildText,permissionOverwrites:[{id:g.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory],deny:[PermissionFlagsBits.SendMessages]}]});
    const failures:string[] = [];
    for (const ch of [...freshChannels.values()].sort((a,b)=>Number(a?.type===ChannelType.GuildCategory)-Number(b?.type===ChannelType.GuildCategory))) {
      if (!ch) continue;
      try { await ch.delete("Owner requested reset"); } catch(e) { failures.push("Channel "+ch.id+": "+String(e)); }
    }
    for (const r of targets.values()) {
      try { await r.delete("Owner requested reset"); } catch(e) { failures.push("Role "+r.id+": "+String(e)); }
    }
    try { await g.roles.everyone.setPermissions(0n,"Owner requested reset"); } catch(e) { failures.push("Everyone permissions: "+String(e)); }
    console.log("Reset results", failures);
    await setup.send({content:failures.length ? `Reset completed with ${failures.length} failures. Check bot logs.` : "Reset complete. This is the public setup channel.",allowedMentions:{parse:[]}});
  } catch(e) {
    console.error(e);
    await i.editReply({content:"Reset stopped: "+String(e).slice(0,1500),components:[]}).catch(()=>{});
  } finally { busy=false; }
});
await client.login(token);
