import { SQL } from "bun";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits as P, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, type Interaction, type Guild } from "discord.js";
import { environment } from "../config/environment";

const db = new SQL(Bun.env.DATABASE_URL!);
const reviewId = "1579028332446748743";
const roles = [
  {name:"Head Prefect", slots:1, description:"Oversee moderators and handle escalated situations.", questions:["Weekly availability","Leadership and moderation experience","How would you handle staff misconduct?","How would you manage the moderation team?"]},
  {name:"Prefect", slots:3, description:"Enforce rules, moderate discussions and resolve disputes.", questions:["Weekly availability","Motivation and moderation experience","How would you handle fandom disputes?","How would you handle repeated rule violations?"]},
  {name:"Head of House", slots:4, description:"Represent your house and coordinate activities and competitions.", questions:["Current house and weekly availability","Leadership experience","What house activities would you organize?","How would you encourage inactive members?"]},
  {name:"Gamekeeper", slots:2, description:"Plan and host K-pop games, quizzes and events.", questions:["Weekly availability","Hosting experience and K-pop knowledge","What games or events would you organize?","How would you handle disruptive participants?"]},
  {name:"Keeper", slots:12, description:"Share verified K-pop news, releases and comeback updates for your house (3 positions per house).", questions:["Weekly availability","Which artists and generations do you follow?","Which news sources do you use?","How would you verify rumors and reports?"]},
  {name:"Apprentice", slots:0, description:"Learn staff responsibilities under supervision.", questions:["Weekly availability","Why do you want to join staff?","Preferred department and relevant skills","How do you respond to feedback?"]}
];
const roleEmojis = ["🛡️","⚖️","🏰","🎮","📰","📚"];
const zones = [...new Set([...Intl.supportedValuesOf("timeZone"),"Etc/UTC"])].sort();
const regions = [...new Set(zones.map(z=>z.split("/")[0]))];
function zoneName(z:string) {
  try {return new Intl.DateTimeFormat("en",{timeZone:z,timeZoneName:"longGeneric"}).formatToParts(new Date()).find(p=>p.type==="timeZoneName")?.value??z;}catch{return z;}
}
function zoneMenu(session:string,region:string,page:number) {
  const list=zones.filter(z=>z.split("/")[0]===region);
  const rows:any[]=[new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("staff:zone:"+session).setPlaceholder("Select your time zone").addOptions(list.slice(page*25,page*25+25).map(z=>({label:z,description:zoneName(z).slice(0,100),value:z}))))];
  rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("staff:page:"+session+":"+region+":"+Math.max(0,page-1)).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(page===0),new ButtonBuilder().setCustomId("staff:page:"+session+":"+region+":"+(page+1)).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled((page+1)*25>=list.length)));
  return rows;
}
function applicationIntro(position:number,expires:Date) {
  const role=roles[position];
  return "**"+role.name+" Application**\n\nThank you for your interest in joining The K:03 Society staff team. "+role.description+" Please answer each question thoughtfully and honestly. Approved applicants begin as Apprentices.\n\n**Application Questions**\n"+role.questions.map((q,k)=>(k+1)+". "+q).join("\n")+"\n\nSelect your geographical region and time zone to begin. Your application expires <t:"+Math.floor(expires.getTime()/1000)+":R>.";
}
function cancelMenu(session:string) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("staff:cancel:"+session).setLabel("Cancel Application").setStyle(ButtonStyle.Danger));
}
function regionMenu(session:string) {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("staff:region:"+session).setPlaceholder("Select your geographical region").addOptions(regions.map(r=>({label:r,value:r}))));
}
const reviewers = ["Headmaster","Deputy Headmaster","High Council","Head Prefect"];
await db`CREATE TABLE IF NOT EXISTS staff_panels (guild TEXT PRIMARY KEY, channel TEXT NOT NULL, message TEXT NOT NULL)`;
await db`CREATE TABLE IF NOT EXISTS staff_applications (id TEXT PRIMARY KEY, guild TEXT NOT NULL, applicant TEXT NOT NULL, position INTEGER NOT NULL, zone TEXT NOT NULL, answers TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', ticket TEXT, review_message TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`;
await db`ALTER TABLE staff_applications ADD COLUMN IF NOT EXISTS house TEXT`;
const houseNames = ["SM","YG","JYP","HYBE"];
async function applicantHouse(guild:Guild,user:string) {
  const [p]=await db`SELECT roles FROM sorting WHERE guild=${guild.id}`;
  if(!p)throw new StaffError("House sorting must be configured first.");
  const mapping=JSON.parse(p.roles);
  const member=await guild.members.fetch({user,force:true});
  const held=houseNames.filter(h=>member.roles.cache.has(mapping[h]));
  if(held.length!==1)throw new StaffError("You must belong to exactly one house to apply for a house position.");
  return held[0];
}
async function houseOpenings(guild:string,house:string,position:number) {
  const [r]=await db`SELECT COUNT(*)::int AS n FROM staff_applications WHERE guild=${guild} AND position=${position} AND house=${house} AND status IN ('accepted','accepting')`;
  return Math.max(0,(position===2?1:3)-Number(r.n));
}
await db`CREATE TABLE IF NOT EXISTS staff_sessions (id TEXT PRIMARY KEY, applicant TEXT NOT NULL, position INTEGER NOT NULL, expires TIMESTAMPTZ NOT NULL)`;
await db`ALTER TABLE staff_sessions ADD COLUMN IF NOT EXISTS dm_message TEXT`;
export async function refreshOpenApplications(guild:Guild) {
  const sessions=await db`SELECT * FROM staff_sessions WHERE expires>NOW()`;
  for(const s of sessions) {
    try {
      const user=await guild.client.users.fetch(s.applicant);
      const dm=await user.createDM();
      const matches=(m:import("discord.js").Message)=>m.author.id===guild.client.user.id&&m.components.some(row=>"components" in row&&row.components.some(component=>"customId" in component&&typeof component.customId==="string"&&component.customId.split(":")[2]===s.id&&component.customId.startsWith("staff:")));
      let m=s.dm_message?await dm.messages.fetch(s.dm_message).catch(()=>null):null;
      if(!m) {
        let before:string|undefined;
        const cutoff=new Date(s.expires).getTime()-3600000;
        while(true) {
          const batch=await dm.messages.fetch({limit:100,...(before?{before}:{})});
          m=batch.find(matches)??null;
          if(m||batch.size<100||!batch.last()||batch.last()!.createdTimestamp<cutoff-60000)break;
          before=batch.last()!.id;
        }
      }
      if(!m||!matches(m)){console.warn("Open application DM not found",s.id);continue;}
      await db`UPDATE staff_sessions SET dm_message=${m.id} WHERE id=${s.id}`;
      const content=applicationIntro(Number(s.position),new Date(s.expires));
      if(m.components.some(row=>"components" in row&&row.components.some(component=>"customId" in component&&component.customId==="staff:cancel:"+s.id))){
        if(m.content!==content)await m.edit({content});
        continue;
      }
      await m.edit({content,components:[regionMenu(s.id),cancelMenu(s.id)]});
    }catch(e){console.error("Open application DM refresh failed",s.id,e);}
  }
}
class StaffError extends Error {}
const locks = new Set<string>();
export const staffCommand = new SlashCommandBuilder().setName("staffapp").setDescription("Publish or update staff recruitment").setDefaultMemberPermissions(P.Administrator);
async function openings(guild:string, position:number) {
  const result = await db`SELECT COUNT(*)::int AS n FROM staff_applications WHERE guild=${guild} AND position=${position} AND status IN ('accepted','accepting')`;
  return Math.max(0, roles[position].slots - Number(result[0].n));
}
async function payload(guild:string) {
  const counts = await Promise.all(roles.map((_,n)=>openings(guild,n)));
  const embed = new EmbedBuilder().setTitle("✦ The K:03 Society | Staff Recruitment").setDescription("**Staff applications are now open!**\n\nExplore the available positions below and select a role to begin your application. All submissions are reviewed privately by senior staff.\n\nApproved applicants begin as **Apprentices**.").setColor(0x7564a5);
  const houseCounts=await Promise.all(houseNames.map(h=>houseOpenings(guild,h,4)));
  const headCounts=await Promise.all(houseNames.map(h=>houseOpenings(guild,h,2)));
  roles.forEach((r,n)=>n!==5&&embed.addFields({name:roleEmojis[n]+" "+r.name+" — "+counts[n]+" opening"+(counts[n]===1?"":"s"),value:r.description+((n===4||n===2)?"\n"+houseNames.map((h,k)=>["🩷","🖤","💚","💜"][k]+" **"+h+"**: "+(n===2?headCounts[k]:houseCounts[k])).join("  •  "):"")}));
  const options = roles.flatMap((r,n)=>counts[n]>0?[{label:r.name,value:String(n),emoji:roleEmojis[n]}]:[]);
  return {embeds:[embed],components:options.length?[new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("staff:apply").setPlaceholder("Select a staff position").addOptions(options))]:[]};
}
export async function refreshStaffPanel(guild:Guild) {
  const p=(await db`SELECT * FROM staff_panels WHERE guild=${guild.id}`)[0];
  if(!p)return;
  const c=await guild.channels.fetch(p.channel);
  if(!c?.isTextBased())throw new StaffError("Recruitment channel missing");
  const m=await c.messages.fetch(p.message);
  await m.edit(await payload(guild.id));
}
function controls(id:string, status:string, ticket?:string) {
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("staff:accept:"+id).setLabel("Accept").setStyle(ButtonStyle.Success).setDisabled(status!=="pending"),
    new ButtonBuilder().setCustomId("staff:reject:"+id).setLabel("Reject").setStyle(ButtonStyle.Danger).setDisabled(status!=="pending"),
    new ButtonBuilder().setCustomId("staff:ticket:"+id).setLabel("Open Ticket").setStyle(ButtonStyle.Secondary).setDisabled(status!=="pending"||!!ticket)
  )];
}
function applicationEmbed(a:any) {
  const r=roles[a.position];
  const answers=JSON.parse(a.answers) as string[];
  return new EmbedBuilder().setTitle(roleEmojis[a.position]+" "+r.name+" Application").setDescription("Applicant: <@"+a.applicant+"> ("+a.applicant+")\nApplication ID: "+a.id+"\nTime zone: "+(/^[+-]/.test(a.zone)?"UTC"+a.zone:a.zone+" — "+zoneName(a.zone))+(a.house?"\nHouse: "+a.house:"")+"\nStatus: "+a.status+(a.ticket?"\nTicket: <#"+a.ticket+">":"")).setTimestamp(new Date(a.created_at)).addFields(r.questions.map((q,n)=>({name:q,value:answers[n]})));
}
async function notify(i:Interaction, user:string, message:string) {
  try { await (await i.client.users.fetch(user)).send(message); return true; } catch { return false; }
}
export async function handleStaff(i:Interaction) {
  if(i.inGuild()&&i.guildId!==environment.guildId)return;
  const guild=i.guild??await i.client.guilds.fetch(environment.guildId);
  try {
    if(i.isChatInputCommand()&&i.commandName==="staffapp") {
      await i.deferReply({flags:MessageFlags.Ephemeral});
      if(!i.inGuild()||!i.memberPermissions?.has(P.Administrator))throw new StaffError("Administrator required.");
      if(!i.channel?.isSendable())throw new StaffError("Use a text channel.");
      const p=(await db`SELECT * FROM staff_panels WHERE guild=${guild.id}`)[0];
      if(p)await refreshStaffPanel(guild);
      else {const m=await i.channel.send(await payload(guild.id));await db`INSERT INTO staff_panels VALUES (${guild.id},${m.channelId},${m.id})`;}
      await i.editReply("Recruitment panel published or updated.");return;
    }
    if(i.isStringSelectMenu()&&i.customId==="staff:apply") {
      const p=(await db`SELECT * FROM staff_panels WHERE guild=${guild.id}`)[0];
      const n=Number(i.values[0]);
      if(!p||p.message!==i.message.id||!roles[n]||!await openings(guild.id,n))throw new StaffError("This position is unavailable.");
      await i.deferReply({flags:MessageFlags.Ephemeral});
      const session=crypto.randomUUID();
      await db`DELETE FROM staff_sessions WHERE expires<=NOW()`;
      const [created]=await db`INSERT INTO staff_sessions (id,applicant,position,expires) VALUES (${session},${i.user.id},${n},NOW()+INTERVAL '1 hour') RETURNING expires`;
      const applicant=await guild.members.fetch({user:i.user.id,force:true});
      try { const dmMessage=await applicant.send({content:applicationIntro(n,new Date(created.expires)),components:[regionMenu(session),cancelMenu(session)]}); await db`UPDATE staff_sessions SET dm_message=${dmMessage.id} WHERE id=${session}`; } catch(e) {
        await db`DELETE FROM staff_sessions WHERE id=${session}`;
        console.error("Application DM delivery failed",e);
        const code=Number((e as {code?:number})?.code);
        if(code===50007||code===50278)throw new StaffError("I couldn’t send your application by DM. Enable Direct Messages in this server’s privacy settings, make sure the bot is not blocked, and try again.");
        throw new StaffError("Your application DM could not be delivered. Please try again later or contact staff.");
      }
      await i.editReply("Your application has been sent to your DMs.");return;
    }
    if(i.isButton()&&i.customId.startsWith("staff:cancel:")) {
      const session=i.customId.split(":")[2];
      const key=guild.id+":"+i.user.id;
      if(locks.has(key))throw new StaffError("Submission already in progress.");
      locks.add(key);
      try {
        const [s]=await db`DELETE FROM staff_sessions WHERE id=${session} AND applicant=${i.user.id} AND expires>NOW() RETURNING id`;
        if(!s)throw new StaffError("This application session is no longer active.");
        await i.update({content:"Your application has been cancelled. You can start a new application from the recruitment panel.",components:[]});
      }finally{locks.delete(key);}
      return;
    }
    if((i.isStringSelectMenu()&&i.customId.startsWith("staff:region:"))||(i.isButton()&&i.customId.startsWith("staff:page:"))) {
      const [, ,session,r,p]=i.customId.split(":");
      const [s]=await db`SELECT * FROM staff_sessions WHERE id=${session} AND applicant=${i.user.id} AND expires>NOW()`;
      if(!s)throw new StaffError("This application session has expired or is no longer valid.");
      const region=i.isStringSelectMenu()?i.values[0]:r;
      const page=i.isStringSelectMenu()?0:Number(p);
      if(!regions.includes(region)||!Number.isInteger(page)||page<0||page*25>=zones.filter(z=>z.split("/")[0]===region).length)throw new StaffError("Invalid time zone page.");
      await i.update({components:[regionMenu(session),...zoneMenu(session,region,page),cancelMenu(session)]});return;
    }
    if(i.isStringSelectMenu()&&i.customId.startsWith("staff:zone:")) {
      const session=i.customId.split(":")[2], zone=i.values[0];
      const [s]=await db`SELECT * FROM staff_sessions WHERE id=${session} AND applicant=${i.user.id} AND expires>NOW()`;
      if(!s)throw new StaffError("This application session has expired, was already submitted, or is no longer valid. Start again from the recruitment panel.");
      const n=Number(s.position);
      if(!roles[n]||!zones.includes(zone))throw new StaffError("Invalid selection.");
      const modal=new ModalBuilder().setCustomId("staff:form:"+session+":"+zones.indexOf(zone)).setTitle(roles[n].name+" Application");
      roles[n].questions.forEach((q,k)=>modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId("q"+k).setLabel(q.slice(0,45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(900))));
      await i.showModal(modal);return;
    }
    if(i.isModalSubmit()&&i.customId.startsWith("staff:form:")) {
      await i.deferReply({flags:MessageFlags.Ephemeral});
      const parts=i.customId.split(":"),session=parts[2],zone=zones[Number(parts[3])];
      const [s]=await db`SELECT * FROM staff_sessions WHERE id=${session} AND applicant=${i.user.id} AND expires>NOW()`;
      if(!s)throw new StaffError("Application expired. Start again from the recruitment panel.");
      const n=Number(s.position);
      if(!roles[n]||!zones.includes(zone)||!await openings(guild.id,n))throw new StaffError("This position is unavailable.");
      const key=guild.id+":"+i.user.id;
      if(locks.has(key))throw new StaffError("Submission already in progress.");
      locks.add(key);
      try {
        const house=(n===4||n===2)?await applicantHouse(guild,i.user.id):null;
        if(house&&!await houseOpenings(guild.id,house,n))throw new StaffError("No openings remain for this position in your house.");
        const pending=await db`SELECT id FROM staff_applications WHERE guild=${guild.id} AND applicant=${i.user.id} AND position=${n} AND status IN ('pending','accepted','accepting')`;
        if(pending.length)throw new StaffError("You already have an active application for this position.");
        const c=await guild.channels.fetch(reviewId);
        if(c?.type!==ChannelType.GuildText||c.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel))throw new StaffError("Private review channel unavailable.");
        const id=crypto.randomUUID(), answers=JSON.stringify(roles[n].questions.map((_,k)=>i.fields.getTextInputValue("q"+k)));
        const [a]=await db`INSERT INTO staff_applications (id,guild,applicant,position,zone,answers,house) VALUES (${id},${guild.id},${i.user.id},${n},${zone},${answers},${house}) RETURNING *`;
        let m;
        try {m=await c.send({embeds:[applicationEmbed(a)],components:controls(id,"pending"),allowedMentions:{parse:[]}});}
        catch(e){await db`DELETE FROM staff_applications WHERE id=${id}`;throw e;}
        await db`UPDATE staff_applications SET review_message=${m.id} WHERE id=${id}`;
        const msg="**✓ Application Received**\n\nYour application for **"+roles[n].name+"** has been received by The K:03 Society. Senior staff will contact you if further information is required.";
        await db`DELETE FROM staff_sessions WHERE id=${session}`;
        await i.editReply(msg);
      } finally {locks.delete(key);}
      return;
    }
    if(i.isButton()&&i.customId.startsWith("staff:")) {
      await i.deferReply({flags:MessageFlags.Ephemeral});
      if(!i.inGuild())throw new StaffError("Review actions must be used in the server.");
      const member=await guild.members.fetch(i.user.id);
      if(i.channelId!==reviewId||!(member.permissions.has(P.Administrator)||member.roles.cache.some(r=>reviewers.includes(r.name))))throw new StaffError("Senior staff only.");
      const [,action,id]=i.customId.split(":");
      const key=guild.id+":review";
      if(locks.has(key))throw new StaffError("Another review is in progress. Try again.");
      locks.add(key);
      try {
        const [a]=await db`SELECT * FROM staff_applications WHERE id=${id} AND guild=${guild.id}`;
        if(!a||a.review_message!==i.message.id||a.status!=="pending")throw new StaffError("This review message is invalid or the application is no longer pending.");
        const r=roles[a.position];
        let dm=true;
        if(action==="accept") {
          if(!await openings(guild.id,a.position))throw new StaffError("No openings remain.");
          if(a.position===4||a.position===2) {
            const house=await applicantHouse(guild,a.applicant);
            if(a.house&&a.house!==house)throw new StaffError("The applicant’s current house differs from the application. Ask them to submit a new application.");
            if(!await houseOpenings(guild.id,house,a.position))throw new StaffError("No openings remain for this position in this house.");
            await db`UPDATE staff_applications SET house=${house} WHERE id=${id}`;
          }
          const target=await guild.members.fetch(a.applicant);
          if(a.position===5)throw new StaffError("Apprentice is no longer a standalone application.");
          const role=(await guild.roles.fetch()).find(x=>x.name==="Apprentice");
          if(!role?.editable||role.permissions.has(P.Administrator))throw new StaffError("Apprentice role is not assignable.");
          await db`UPDATE staff_applications SET status='accepting' WHERE id=${id}`;
          try {await target.roles.add(role,"Approved staff application: "+r.name);}catch(e){await db`UPDATE staff_applications SET status='pending' WHERE id=${id}`;throw e;}
          await db`UPDATE staff_applications SET status='accepted' WHERE id=${id}`;
          dm=await notify(i,a.applicant,"Your application for **"+r.name+"** has been accepted. You have been assigned the Apprentice role for training.");
          await refreshStaffPanel(guild).catch(console.error);
        } else if(action==="reject") {
          await db`UPDATE staff_applications SET status='rejected' WHERE id=${id}`;
          dm=await notify(i,a.applicant,"Your application for **"+r.name+"** was not accepted. Thank you for applying.");
        } else if(action==="ticket") {
          if(a.ticket)throw new StaffError("Ticket already exists.");
          await guild.members.fetch(a.applicant);
          const staff=(await guild.roles.fetch()).filter(x=>reviewers.includes(x.name));
          const allow=[P.ViewChannel,P.SendMessages,P.ReadMessageHistory];
          const c=await guild.channels.create({name:"application-"+id.slice(0,8),type:ChannelType.GuildText,parent:i.channel?.type===ChannelType.GuildText?i.channel.parentId:undefined,permissionOverwrites:[{id:guild.id,deny:[P.ViewChannel]},{id:a.applicant,allow},{id:guild.client.user.id,allow:[...allow,P.ManageChannels]},...staff.map(x=>({id:x.id,allow}))]});
          await db`UPDATE staff_applications SET ticket=${c.id} WHERE id=${id}`;
          await c.send({content:"Application discussion for <@"+a.applicant+">.",embeds:[applicationEmbed(a)],allowedMentions:{users:[a.applicant]}});
          dm=await notify(i,a.applicant,"Senior staff opened an application ticket: <#"+c.id+">");
        } else throw new StaffError("Unknown action.");
        const [updated]=await db`SELECT * FROM staff_applications WHERE id=${id}`;
        await i.message.edit({embeds:[applicationEmbed(updated)],components:controls(id,updated.status,updated.ticket)});
        await i.editReply("Review action completed."+(dm?"":" The applicant could not be notified by DM. Their privacy settings may prevent delivery; contact them separately."));
      } finally {locks.delete(key);}
    }
  } catch(e) {
    console.error("Staff application error",e);
    const code=Number((e as {code?:number})?.code);
    const msg=e instanceof StaffError?e.message:code===10007?"The required server member could not be found.":code===50013||code===50001?"The bot lacks the permissions or access required for this action. Contact an administrator.":code===10003||code===10008?"The required channel or message no longer exists or is unavailable. Contact staff.":"The application action could not be completed or confirmed. Contact staff before retrying if you already submitted or reviewed an application.";
    if(i.isRepliable()) {if(i.deferred||i.replied)await i.editReply(msg).catch(console.error);else await i.reply({content:msg,flags:MessageFlags.Ephemeral}).catch(console.error);}
  }
}
