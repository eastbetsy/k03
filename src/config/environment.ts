function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing environment variable: " + name);
  return value;
}
export const environment = {
  token: required("DISCORD_TOKEN"),
  guildId: required("DISCORD_GUILD_ID"),
};
