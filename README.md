# k03

A Discord bot foundation using Bun and discord.js, intended for multiple servers.

## Running

Set the `DISCORD_TOKEN` environment variable, then run:

```sh
bun install
bun run start
```

No database is currently required. Keep Public Bot disabled in the Discord Developer Portal. Future slash commands should be registered globally, not against a hardcoded guild ID. No server-specific roles, channels, rules, or features are configured.
