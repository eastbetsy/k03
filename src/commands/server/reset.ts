import { environment } from "../../config/environment";
import { type ChatInputCommandInteraction, ChannelType, MessageFlags, GuildFeature, ButtonBuilder, ButtonStyle, ActionRowBuilder } from "discord.js";
import { serverConfig } from "../../config/server";
import { permissions } from "../../config/permissions";
const settings = serverConfig.reset;
let busy = false;
let busyUntil = 0;
export async function reset(i: ChatInputCommandInteraction) {
  const g = i.guild;
  if (!g || g.id !== environment.guildId || i.user.id !== g.ownerId) {
    await i.reply({content:"Server owner only.",flags:MessageFlags.Ephemeral}); return;
  }
  if (busy && Date.now() > busyUntil + 5000) busy = false;
  if (busy) { await i.reply({content:`A reset is already pending. It expires in ${Math.max(0, Math.ceil((busyUntil - Date.now()) / 1000))} seconds. Wait for it to expire, then run /server reset again.`,flags:MessageFlags.Ephemeral}); return; }
  busy = true;
  busyUntil = Date.now() + settings.confirmationTimeoutMs;
  try {
    await i.deferReply({flags:MessageFlags.Ephemeral});
    const me = await g.members.fetchMe();
    if (!me.permissions.has(permissions.resetRequired)) throw new Error("Bot requires Administrator for this reset.");
    const channels = await g.channels.fetch();
    const roles = await g.roles.fetch();
    const targets = roles.filter(r => r.id !== g.id && !r.managed);
    if (targets.some(r => !r.editable)) throw new Error("Move the bot role above all removable roles first.");
    const button = new ButtonBuilder().setCustomId("reset:"+i.id).setLabel("Permanently reset").setStyle(ButtonStyle.Danger);
    const cancel = new ButtonBuilder().setCustomId("cancel:"+i.id).setLabel("Cancel").setStyle(ButtonStyle.Secondary);
    const msg = await i.editReply({content:`Delete ${channels.size} channels and ${targets.size} roles, disable Community and reset permissions? Messages cannot be recovered. Confirm within ${settings.confirmationTimeoutMs / 1000} seconds.`,components:[new ActionRowBuilder<ButtonBuilder>().addComponents(button, cancel)]});
    const click = await msg.awaitMessageComponent({filter:b => b.isButton() && b.user.id === g.ownerId && (b.customId === "reset:"+i.id || b.customId === "cancel:"+i.id),time:settings.confirmationTimeoutMs}).catch(()=>null);
    if (!click) { await i.editReply({content:"Reset cancelled.",components:[]}); return; }
    if (click.customId === "cancel:"+i.id) { await click.update({content:"Reset cancelled.",components:[]}); return; }
    await click.update({content:"Reset running. Results will appear in the setup channel.",components:[]});
    await g.fetch();
    if (i.user.id !== g.ownerId) throw new Error("Ownership changed.");
    const freshRoles = await g.roles.fetch();
    const freshChannels = await g.channels.fetch();
    if (freshRoles.filter(r=>r.id!==g.id&&!r.managed).some(r=>!targets.has(r.id)||!r.editable) || freshChannels.some(c=>c !== null && !channels.has(c.id))) throw new Error("Server changed; run reset again.");
    if (g.features.includes(GuildFeature.Community)) {
      const onboarding = await g.fetchOnboarding();
      if (onboarding.enabled) await g.editOnboarding({enabled:false});
      await g.edit({features:g.features.filter(feature => feature !== GuildFeature.Community), reason:settings.reason});
    }
    const setup = await g.channels.create({name:settings.setupChannel,type:ChannelType.GuildText,permissionOverwrites:[{id:g.id,allow:permissions.setupAllow,deny:permissions.setupDeny}]});
    const failures:string[] = [];
    for (const ch of [...freshChannels.values()].sort((a,b)=>Number(a?.type===ChannelType.GuildCategory)-Number(b?.type===ChannelType.GuildCategory))) {
      if (!ch) continue;
      try { await ch.delete(settings.reason); } catch(e) { failures.push("Channel "+ch.id+": "+String(e)); }
    }
    for (const r of targets.values()) {
      try { await r.delete(settings.reason); } catch(e) { failures.push("Role "+r.id+": "+String(e)); }
    }
    try { await g.roles.everyone.setPermissions(permissions.everyoneBaseline,settings.reason); } catch(e) { failures.push("Everyone permissions: "+String(e)); }
    console.log("Reset results", failures);
    await setup.send({content:failures.length ? `Reset completed with ${failures.length} failures. Check bot logs.` : "Reset complete. This is the public setup channel.",allowedMentions:{parse:[]}});
  } catch(e) {
    console.error(e);
    await i.editReply({content:"Reset stopped: "+String(e).slice(0,1500),components:[]}).catch(()=>{});
  } finally { busy=false; }

}
