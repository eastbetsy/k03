import { SQL } from "bun";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits as P, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, type Interaction, type Guild, type Message } from "discord.js";


const db = new SQL(Bun.env.DATABASE_URL!);
await db`CREATE TABLE IF NOT EXISTS staff_config (guild TEXT PRIMARY KEY, review_channel TEXT NOT NULL, reviewer_role TEXT NOT NULL, apprentice_role TEXT NOT NULL)`;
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
function validZone(z:string) { return typeof z==="string" && z.trim().length>0 && z.length<=80 && /^[\p{L}\p{N} /_:+().-]+$/u.test(z); }
function zoneName(z:string) {
  try {return new Intl.DateTimeFormat("en",{timeZone:z,timeZoneName:"longGeneric"}).formatToParts(new Date()).find(p=>p.type==="timeZoneName")?.value??z;}catch{return z;}
}
function applicationIntro(position:number,expires:Date) {
  const role=roles[position];
  return "**"+role.name+" Application**\n\nThank you for your interest in joining the staff team. "+role.description+" Please answer each question thoughtfully and honestly. Approved applicants begin as Apprentices.\n\n**Application Questions**\n"+role.questions.map((q,k)=>(k+1)+". "+q).join("\n")+"\n\nReply to each question directly in this DM, one at a time. Your application expires <t:"+Math.floor(expires.getTime()/1000)+":R>.\n\n";
}
function questionEmbed(position:number,step:number) {
 const role=roles[position], total=role.questions.length+1;
 return new EmbedBuilder().setTitle(role.name+" Application").setColor(0x7564a5)
 .setDescription("*Question "+(step+1)+" of "+total+"*\n\n**"+(step===0?"What is your time zone?**\n(e.g. EST, GMT, KST)":role.questions[step-1]+"**")+"\n\nReply directly to this message with your answer.\n\n`"+"■".repeat(step+1)+"□".repeat(total-step-1)+"` "+Math.round((step+1)/total*100)+"% progress")
 .setFooter({text:"Staff Recruitment"});
}
function cancelMenu(session:string,review=false) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("staff:cancel:"+session).setLabel(review?"Revoke Application":"Cancel Application").setStyle(ButtonStyle.Danger));
}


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
await db`ALTER TABLE staff_sessions ADD COLUMN IF NOT EXISTS guild TEXT`;
await db`UPDATE staff_sessions SET guild=(SELECT MIN(guild) FROM staff_panels) WHERE guild IS NULL AND (SELECT COUNT(*) FROM staff_panels)=1`;
export async function refreshOpenApplications(guild:Guild) {
  const sessions=await db`SELECT * FROM staff_sessions WHERE guild=${guild.id} AND expires>NOW()`;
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
    }catch(e){console.error("Open application DM refresh failed",s.id,e);}
  }
}
await db`ALTER TABLE staff_sessions ADD COLUMN IF NOT EXISTS draft TEXT`;
function reviewMenu(id:string) {
 return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("staff:submit:"+id).setLabel("Submit Application").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("staff:edit:"+id).setLabel("Edit Answers").setStyle(ButtonStyle.Secondary));
}
export async function handleApplicationMessage(m:Message) {
 if(m.author.bot||m.inGuild())return;
 const key="dm:"+m.author.id;
 if(locks.has(key))return;
 locks.add(key);
 try{
 const [s]=await db`SELECT * FROM staff_sessions WHERE applicant=${m.author.id} AND guild IS NOT NULL AND expires>NOW() ORDER BY expires DESC LIMIT 1`;
 if(!s)return;
 const draft=s.draft?JSON.parse(s.draft):{zone:"",answers:[]};
 const wasEditing=Number.isInteger(draft.editQuestion);
 const questions=roles[s.position].questions;
 if(Number.isInteger(draft.editQuestion)){
 const step=draft.editQuestion, answer=m.content.trim();
 if(step===0?!validZone(answer):(!answer||answer.length>900)){await m.reply(step===0?"Enter your time zone, such as EST, GMT or KST.":"Your answer must contain 1–900 characters.");return;}
 if(step===0)draft.zone=answer;else draft.answers[step-1]=answer;
 delete draft.editQuestion;
 const [updated]=await db`UPDATE staff_sessions SET draft=${JSON.stringify(draft)} WHERE id=${s.id} AND expires>NOW() RETURNING id`;
 if(!updated)return;
 }else if(draft.answers.length<questions.length){
 const answer=m.content.trim();
 if(!draft.zone){
   if(!validZone(answer)){await m.reply("Enter your time zone, such as EST, GMT or KST.");return;}
   draft.zone=answer;
 }else{
   if(!answer||answer.length>900){await m.reply("Your answer must contain 1–900 characters.");return;}
   draft.answers.push(answer);
 }
 const [updated]=await db`UPDATE staff_sessions SET draft=${JSON.stringify(draft)} WHERE id=${s.id} AND expires>NOW() RETURNING id`;
 if(!updated)return;
 if(draft.answers.length<questions.length){
   await m.reply({embeds:[questionEmbed(s.position,draft.answers.length+1)],allowedMentions:{parse:[],repliedUser:false}});
   return;
 }
 }
 const [saved]=await db`SELECT draft,dm_message FROM staff_sessions WHERE id=${s.id} AND expires>NOW()`;
 if(!saved)return;
 const completed=JSON.parse(saved.draft);
 if(!completed.zone||completed.answers.length!==questions.length)return;
 const previous=saved.dm_message?await m.channel.messages.fetch({message:saved.dm_message,force:true}).catch(()=>null):null;
 if(!wasEditing&&previous?.embeds.some(e=>e.title===roles[s.position].name+" | Application Review")&&previous.components.some(row=>"components" in row&&row.components.some(component=>"customId" in component&&component.customId==="staff:submit:"+s.id))){
   await m.reply("Your application review is already available. Use the buttons on that message.");return;
 }
 const review=await m.reply({embeds:[new EmbedBuilder().setTitle(roles[s.position].name+" | Application Review").setColor(0x7564a5).setDescription("Review your answers before submitting. Nothing is sent to staff until you confirm.").addFields({name:"1. Time zone",value:completed.zone},...questions.map((q,k)=>({name:(k+2)+". "+q,value:completed.answers[k]}))).setFooter({text:"Submit to confirm • Edit to revise • Revoke to withdraw"})],components:[reviewMenu(s.id),cancelMenu(s.id,true)],allowedMentions:{parse:[],repliedUser:false}});
 await db`UPDATE staff_sessions SET dm_message=${review.id} WHERE id=${s.id}`;

 }finally{locks.delete(key);}
}
class StaffError extends Error {}
const locks = new Set<string>();
await db`CREATE TABLE IF NOT EXISTS staff_guild_restart_limits (guild TEXT NOT NULL, applicant TEXT NOT NULL, next_start TIMESTAMPTZ NOT NULL, PRIMARY KEY (guild, applicant))`;
await db`CREATE TABLE IF NOT EXISTS staff_tickets (channel TEXT PRIMARY KEY, guild TEXT NOT NULL, applicant TEXT NOT NULL, application TEXT NOT NULL, claimed_by TEXT, closed BOOLEAN NOT NULL DEFAULT FALSE)`;
function ticketControls(closed=false,claimed=false){
 return [new ActionRowBuilder<ButtonBuilder>().addComponents(
 new ButtonBuilder().setCustomId("staff:ticketmanage:"+(claimed?"unclaim":"claim")).setLabel(claimed?"Unclaim":"Claim").setStyle(ButtonStyle.Primary).setDisabled(closed),
 new ButtonBuilder().setCustomId("staff:ticketmanage:"+(closed?"reopen":"close")).setLabel(closed?"Reopen":"Close").setStyle(closed?ButtonStyle.Success:ButtonStyle.Secondary),
 new ButtonBuilder().setCustomId("staff:ticketmanage:delete").setLabel("Delete").setStyle(ButtonStyle.Danger).setDisabled(!closed))];
}

export const staffCommand = new SlashCommandBuilder().setName("staffapp").setDescription("Publish, update or reset staff recruitment").setDefaultMemberPermissions(P.Administrator).addStringOption(o=>o.setName("action").setDescription("Recruitment action").addChoices({name:"Publish or update",value:"publish"},{name:"Reset all applications",value:"reset"})).addChannelOption(o=>o.setName("review_channel").setDescription("Private staff review channel").addChannelTypes(ChannelType.GuildText)).addRoleOption(o=>o.setName("reviewer_role").setDescription("Role authorized to review applications")).addRoleOption(o=>o.setName("apprentice_role").setDescription("Role assigned to accepted applicants"));
async function openings(guild:string, position:number) {
  const result = await db`SELECT COUNT(*)::int AS n FROM staff_applications WHERE guild=${guild} AND position=${position} AND status IN ('accepted','accepting')`;
  return Math.max(0, roles[position].slots - Number(result[0].n));
}
async function payload(guild:string) {
  const counts = await Promise.all(roles.map((_,n)=>openings(guild,n)));
  const embed = new EmbedBuilder().setTitle("✦ Staff Recruitment").setDescription("**Staff applications are now open!**\n\nExplore the available positions below and select a role to begin your application. All submissions are reviewed privately by senior staff.\n\nApproved applicants begin as **Apprentices**.\n\nYou have **60 minutes** to complete and submit your application after selecting a position.").setColor(0x7564a5);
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
  return new EmbedBuilder().setTitle(roleEmojis[a.position]+" "+r.name+" Application").setDescription("Applicant: <@"+a.applicant+"> ("+a.applicant+")\nApplication ID: "+a.id+"\nTime zone: "+(/^[+-]/.test(a.zone)?"UTC"+a.zone:a.zone)+(a.house?"\nHouse: "+a.house:"")+"\nStatus: "+a.status+(a.ticket?"\nTicket: <#"+a.ticket+">":"")).setTimestamp(new Date(a.created_at)).addFields(r.questions.map((q,n)=>({name:q,value:answers[n]})));
}
async function notify(i:Interaction, user:string, message:string) {
  try { await (await i.client.users.fetch(user)).send(message); return true; } catch { return false; }
}
export async function handleStaff(i:Interaction) {
  try {
    const sessionId=(i.isButton()||i.isStringSelectMenu())?i.customId.split(":")[2]:undefined;
    const dmSession=!i.inGuild()&&sessionId?(await db`SELECT guild FROM staff_sessions WHERE id=${sessionId} AND applicant=${i.user.id} AND expires>NOW()`)[0]:null;
    const guild=i.guild??(dmSession?.guild?await i.client.guilds.fetch(dmSession.guild):null);
    if(!guild)throw new StaffError("This application session is no longer active.");
    let [config]=await db`SELECT * FROM staff_config WHERE guild=${guild.id}`;
    if(i.isChatInputCommand()&&i.commandName==="staffapp") {
      await i.deferReply({flags:MessageFlags.Ephemeral});
      if(!i.inGuild()||!i.memberPermissions?.has(P.Administrator))throw new StaffError("Administrator required.");
      if(i.options.getString("action")==="reset"){
        await db.begin(async tx=>{
          await tx`DELETE FROM staff_applications WHERE guild=${guild.id}`;
          await tx`DELETE FROM staff_sessions WHERE guild=${guild.id}`;
          await tx`DELETE FROM staff_guild_restart_limits WHERE guild=${guild.id}`;
        });
        await refreshStaffPanel(guild).catch(console.error);
        await i.editReply("All staff applications, active sessions and reopening cooldowns have been reset.");
        return;
      }
      const review=i.options.getChannel("review_channel");
      const reviewer=i.options.getRole("reviewer_role");
      const apprentice=i.options.getRole("apprentice_role");
      if(review||reviewer||apprentice){
        if(!review||!reviewer||!apprentice)throw new StaffError("Provide all three configuration options together.");
        const channel=await guild.channels.fetch(review.id);
        const role=await guild.roles.fetch(apprentice.id);
        if(channel?.type!==ChannelType.GuildText||channel.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel)||reviewer.id===guild.id||!role?.editable||role.managed||role.permissions.has(P.Administrator)||role.id===reviewer.id)throw new StaffError("Choose a private review channel and distinct, valid staff roles.");
        [config]=await db`INSERT INTO staff_config (guild,review_channel,reviewer_role,apprentice_role) VALUES (${guild.id},${review.id},${reviewer.id},${apprentice.id}) ON CONFLICT (guild) DO UPDATE SET review_channel=EXCLUDED.review_channel,reviewer_role=EXCLUDED.reviewer_role,apprentice_role=EXCLUDED.apprentice_role RETURNING *`;
      }
      if(!config)throw new StaffError("Configure review_channel, reviewer_role and apprentice_role first.");
      if(!i.channel?.isSendable())throw new StaffError("Use a text channel.");
      const p=(await db`SELECT * FROM staff_panels WHERE guild=${guild.id}`)[0];
      let replacePanel=!p;
      if(p){
        try { await refreshStaffPanel(guild); }
        catch(e){ if(![10003,10008].includes(Number((e as {code?:number}).code)))throw e; replacePanel=true; }
      }
      if(replacePanel){const m=await i.channel.send(await payload(guild.id));await db`INSERT INTO staff_panels (guild,channel,message) VALUES (${guild.id},${m.channelId},${m.id}) ON CONFLICT (guild) DO UPDATE SET channel=EXCLUDED.channel,message=EXCLUDED.message`;}
      await i.editReply("Recruitment panel published or updated.");return;
    }
    if(!config)throw new StaffError("Staff recruitment is not configured in this server.");
    const reviewId=config.review_channel;
    if(i.isStringSelectMenu()&&i.customId==="staff:apply") {
      const p=(await db`SELECT * FROM staff_panels WHERE guild=${guild.id}`)[0];
      const n=Number(i.values[0]);
      if(!p||p.message!==i.message.id||!roles[n]||!await openings(guild.id,n))throw new StaffError("This position is unavailable.");
      await i.deferReply({flags:MessageFlags.Ephemeral});
      const startKey="start:"+i.user.id;
      if(locks.has(startKey))throw new StaffError("Application start already in progress.");
      locks.add(startKey);
      try {
      const active=await db`SELECT * FROM staff_sessions WHERE applicant=${i.user.id} AND expires>NOW()`;
      if(active.length){
        const dm=await i.user.createDM();
        for(const s of active){
          if(s.guild!==guild.id)throw new StaffError("Finish or cancel your open application in the other server first.");
          let message;
          try {
            if(s.dm_message)message=await dm.messages.fetch({message:s.dm_message,force:true});
            else {
              const recent=await dm.messages.fetch({limit:100});
              message=recent.find(m=>m.author.id===i.client.user.id&&m.components.some(row=>"components" in row&&row.components.some(component=>"customId" in component&&component.customId==="staff:cancel:"+s.id)));
            }
          }catch(e){if(Number((e as {code?:number})?.code)!==10008)throw e;}
          if(message&&message.author.id===i.client.user.id&&message.components.some(row=>"components" in row&&row.components.some(component=>"customId" in component&&component.customId==="staff:cancel:"+s.id)))throw new StaffError("You already have an open application. Continue it in your DMs or cancel it first.");
          await db`DELETE FROM staff_sessions WHERE id=${s.id} AND applicant=${i.user.id}`;
        }
      }
      if(i.user.id!==guild.ownerId){
      const [allowed]=await db`INSERT INTO staff_guild_restart_limits (guild,applicant,next_start) VALUES (${guild.id},${i.user.id},NOW()+INTERVAL '5 minutes') ON CONFLICT (guild,applicant) DO UPDATE SET next_start=EXCLUDED.next_start WHERE staff_guild_restart_limits.next_start<=NOW() RETURNING applicant`;
      if(!allowed){const [limit]=await db`SELECT next_start FROM staff_guild_restart_limits WHERE guild=${guild.id} AND applicant=${i.user.id}`;throw new StaffError("You've been rate limited. Please try again <t:"+Math.floor(new Date(limit.next_start).getTime()/1000)+":R>.");}
      }
      const session=crypto.randomUUID();
      await db`DELETE FROM staff_sessions WHERE guild=${guild.id} AND (expires<=NOW() OR applicant=${i.user.id})`;
      const [created]=await db`INSERT INTO staff_sessions (id,guild,applicant,position,expires) VALUES (${session},${guild.id},${i.user.id},${n},NOW()+INTERVAL '1 hour') RETURNING expires`;
      const applicant=await guild.members.fetch({user:i.user.id,force:true});
      try { const dmMessage=await applicant.send({content:applicationIntro(n,new Date(created.expires)),embeds:[questionEmbed(n,0)],components:[cancelMenu(session)]}); await db`UPDATE staff_sessions SET dm_message=${dmMessage.id} WHERE id=${session}`; } catch(e) {
        await db`DELETE FROM staff_sessions WHERE id=${session}`;
        await db`DELETE FROM staff_guild_restart_limits WHERE guild=${guild.id} AND applicant=${i.user.id}`;
        console.error("Application DM delivery failed",e);
        const code=Number((e as {code?:number})?.code);
        if(code===50007||code===50278)throw new StaffError("I couldn’t send your application by DM. Enable Direct Messages in this server’s privacy settings, make sure the bot is not blocked, and try again.");
        throw new StaffError("Your application DM could not be delivered. Please try again later or contact staff.");
      }
      await i.editReply("Your application has been sent to your DMs.");return;
      }finally{locks.delete(startKey);}
    }
    if(i.isButton()&&i.customId.startsWith("staff:cancel:")) {
      const session=i.customId.split(":")[2];
      const key=guild.id+":"+i.user.id;
      if(locks.has(key))throw new StaffError("Submission already in progress.");
      locks.add(key);
      try {
        const [s]=await db`DELETE FROM staff_sessions WHERE id=${session} AND guild=${guild.id} AND applicant=${i.user.id} RETURNING id`;
        if(!s)throw new StaffError("This application session is no longer active.");
        const [limit]=i.user.id===guild.ownerId?[]:await db`SELECT next_start FROM staff_guild_restart_limits WHERE guild=${guild.id} AND applicant=${i.user.id} AND next_start>NOW()`;
        await i.reply({content:"Your application has been cancelled."+(limit?" You can reopen an application <t:"+Math.floor(new Date(limit.next_start).getTime()/1000)+":R>.":" You can start a new application from the recruitment panel."),components:[],embeds:[]});
      }finally{locks.delete(key);}
      return;
    }
    if(i.isButton()&&i.customId.startsWith("staff:edit:")) {
      const session=i.customId.split(":")[2];
      const [s]=await db`SELECT * FROM staff_sessions WHERE id=${session} AND guild=${guild.id} AND applicant=${i.user.id} AND dm_message=${i.message.id} AND expires>NOW()`;
      if(!s)throw new StaffError("This application session is no longer active.");
      const questions=["Time zone",...roles[s.position].questions];
      await i.reply({content:"Which question would you like to edit?",components:[new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId("staff:editquestion:"+session+":"+i.message.id).setPlaceholder("Select a question").addOptions(questions.map((q,k)=>({label:"Question "+(k+1),description:q.slice(0,100),value:String(k)}))))]});
      return;
    }
    if(i.isStringSelectMenu()&&i.customId.startsWith("staff:editquestion:")) {
      const [, ,session,reviewId]=i.customId.split(":");
      const key=guild.id+":"+i.user.id;
      if(locks.has(key))throw new StaffError("Application action in progress.");
      locks.add(key);
      try{
      const [s]=await db`SELECT * FROM staff_sessions WHERE id=${session} AND guild=${guild.id} AND applicant=${i.user.id} AND dm_message=${reviewId} AND expires>NOW()`;
      if(!s)throw new StaffError("This question selection is no longer active.");
      const step=Number(i.values[0]),draft=JSON.parse(s.draft);
      if(!Number.isInteger(step)||step<0||step>roles[s.position].questions.length||draft.answers.length!==roles[s.position].questions.length)throw new StaffError("Invalid question selection.");
      draft.editQuestion=step;
      const [saved]=await db`UPDATE staff_sessions SET draft=${JSON.stringify(draft)} WHERE id=${session} AND guild=${guild.id} AND applicant=${i.user.id} AND expires>NOW() RETURNING id`;
      if(!saved)throw new StaffError("This application session is no longer active.");
      await i.reply({content:"Type your replacement answer below.",embeds:[questionEmbed(s.position,step)],components:[cancelMenu(session)]});
      }finally{locks.delete(key);}
      return;
    }
    if(i.isButton()&&i.customId.startsWith("staff:submit:")) {
      await i.deferReply();
      const session=i.customId.split(":")[2];
      const [s]=await db`SELECT * FROM staff_sessions WHERE id=${session} AND guild=${guild.id} AND applicant=${i.user.id} AND dm_message=${i.message.id} AND expires>NOW()`;
      if(!s)throw new StaffError("Application expired. Start again from the recruitment panel.");
      if(!s.draft||Number.isInteger(JSON.parse(s.draft).editQuestion)||JSON.parse(s.draft).answers.length!==roles[s.position].questions.length)throw new StaffError("Answer all questions before submitting.");
      const {zone,answers:submittedAnswers}=JSON.parse(s.draft);
      const n=Number(s.position);
      if(!validZone(zone))throw new StaffError("Enter your time zone, such as EST, GMT, KST or UTC+8.");
      if(!roles[n]||!await openings(guild.id,n))throw new StaffError("This position is unavailable.");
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
        const id=crypto.randomUUID(), answers=JSON.stringify(submittedAnswers);
        const [a]=await db`INSERT INTO staff_applications (id,guild,applicant,position,zone,answers,house) VALUES (${id},${guild.id},${i.user.id},${n},${zone},${answers},${house}) RETURNING *`;
        let m;
        try {m=await c.send({embeds:[applicationEmbed(a)],components:controls(id,"pending"),allowedMentions:{parse:[]}});}
        catch(e){await db`DELETE FROM staff_applications WHERE id=${id}`;throw e;}
        await db`UPDATE staff_applications SET review_message=${m.id} WHERE id=${id}`;
        const msg="**✓ Application Received**\n\nYour application for **"+roles[n].name+"** has been received by the server staff. Senior staff will contact you if further information is required.";
        await db`DELETE FROM staff_sessions WHERE id=${session}`;
        await i.editReply({content:msg,embeds:[],components:[]});
      } finally {locks.delete(key);}
      return;
    }
    if(i.isButton()&&i.customId.startsWith("staff:ticketmanage:")){
      if(!i.inGuild()||i.channel?.type!==ChannelType.GuildText)throw new StaffError("Use this in an application ticket.");
      await i.deferReply({flags:MessageFlags.Ephemeral});
      const channel=i.channel, member=await guild.members.fetch(i.user.id);
      const senior=member.permissions.has(P.Administrator)||member.roles.cache.has(config.reviewer_role);
      const key=guild.id+":ticket:"+channel.id;
      if(locks.has(key))throw new StaffError("Another ticket action is in progress.");
      locks.add(key);
      try{
      let [t]=await db`SELECT * FROM staff_tickets WHERE channel=${channel.id} AND guild=${guild.id}`;
      if(!t)throw new StaffError("This ticket is not registered.");
      const action=i.customId.split(":")[2];
      if(!senior&&!(action==="close"&&t.applicant===i.user.id))throw new StaffError("Senior staff only.");
      let message="";
      if(action==="claim"){
        if(t.closed||t.claimed_by)throw new StaffError("This ticket is closed or already claimed.");
        await db`UPDATE staff_tickets SET claimed_by=${i.user.id} WHERE channel=${channel.id}`;
        message="Ticket claimed by <@"+i.user.id+">.";
      }else if(action==="unclaim"){
        if(t.closed||!t.claimed_by)throw new StaffError("This ticket is not claimed.");
        if(t.claimed_by!==i.user.id&&!member.permissions.has(P.Administrator))throw new StaffError("Only the assigned staff member or an administrator can unclaim this ticket.");
        await db`UPDATE staff_tickets SET claimed_by=NULL WHERE channel=${channel.id}`;
        message="Ticket unclaimed.";
      }else if(action==="close"){
        if(t.closed)throw new StaffError("This ticket is already closed.");
        await channel.permissionOverwrites.edit(t.applicant,{SendMessages:false});
        await db`UPDATE staff_tickets SET closed=TRUE WHERE channel=${channel.id}`;
        message="Ticket closed by <@"+i.user.id+">.";
      }else if(action==="reopen"){
        if(!t.closed)throw new StaffError("This ticket is already open.");
        await channel.permissionOverwrites.edit(t.applicant,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true});
        await db`UPDATE staff_tickets SET closed=FALSE WHERE channel=${channel.id}`;
        message="Ticket reopened by <@"+i.user.id+">.";
      }else if(action==="delete"){
        if(!t.closed)throw new StaffError("Close the ticket before deleting it.");
        await i.editReply({content:"Permanently delete this ticket and its messages?",components:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("staff:ticketmanage:confirmdelete").setLabel("Confirm Delete").setStyle(ButtonStyle.Danger))]});return;
      }else if(action==="confirmdelete"){
        if(!t.closed)throw new StaffError("Close the ticket before deleting it.");
        await i.editReply("Deleting ticket.");
        await channel.delete("Staff application ticket deleted by "+i.user.id);
        await db`DELETE FROM staff_tickets WHERE channel=${channel.id}`;
        await db`UPDATE staff_applications SET ticket=NULL WHERE ticket=${channel.id}`;
        return;
      }else throw new StaffError("Unknown ticket action.");
      [t]=await db`SELECT * FROM staff_tickets WHERE channel=${channel.id}`;
      await channel.send({content:message,components:ticketControls(t.closed,!!t.claimed_by),allowedMentions:{parse:[]}});
      await i.editReply("Ticket updated.");
      }finally{locks.delete(key);}
      return;
    }
    if(i.isButton()&&i.customId.startsWith("staff:")) {
      await i.deferReply({flags:MessageFlags.Ephemeral});
      if(!i.inGuild())throw new StaffError("Review actions must be used in the server.");
      const member=await guild.members.fetch(i.user.id);
      if(i.channelId!==reviewId||!(member.permissions.has(P.Administrator)||member.roles.cache.has(config.reviewer_role)))throw new StaffError("Senior staff only.");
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
          const role=await guild.roles.fetch(config.apprentice_role);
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
          const staff=(await guild.roles.fetch()).filter(x=>x.id===config.reviewer_role);
          const allow=[P.ViewChannel,P.SendMessages,P.ReadMessageHistory];
          const c=await guild.channels.create({name:"application-"+id.slice(0,8),type:ChannelType.GuildText,parent:i.channel?.type===ChannelType.GuildText?i.channel.parentId:undefined,permissionOverwrites:[{id:guild.id,deny:[P.ViewChannel]},{id:a.applicant,allow},{id:guild.client.user.id,allow:[...allow,P.ManageChannels]},...staff.map(x=>({id:x.id,allow}))]});
          await db`UPDATE staff_applications SET ticket=${c.id} WHERE id=${id}`;
          await db`INSERT INTO staff_tickets (channel,guild,applicant,application) VALUES (${c.id},${guild.id},${a.applicant},${id})`;
          await c.send({content:"Application discussion for <@"+a.applicant+">.",embeds:[applicationEmbed(a)],components:ticketControls(),allowedMentions:{users:[a.applicant]}});
          dm=await notify(i,a.applicant,"Senior staff are requesting additional information regarding your application. Please respond in <#"+c.id+"> within 48 hours. Failure to respond within this timeframe will result in your application being revoked, and you will need to reapply.");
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
    if(i.isRepliable()) {if(i.deferred||i.replied)await i.editReply(msg).catch(console.error);else await i.reply({content:msg,...(i.inGuild()?{flags:MessageFlags.Ephemeral}:{})}).catch(console.error);}
  }
}
