# k03

A Discord bot foundation using Bun and discord.js, intended for multiple servers.

## Running

Set the `DISCORD_TOKEN` environment variable, then run:

```sh
bun install
bun run start
```

Set `DATABASE_URL` to your PostgreSQL connection URL to enable persistent suggestions and per-server configuration. The bot creates its tables automatically when first used. Keep Public Bot disabled in the Discord Developer Portal. Future slash commands should be registered globally, not against a hardcoded guild ID. No server-specific roles, channels, rules, or features are configured.

## Backlog

- `/backlog` displays up to eight titles per page, with category filtering and navigation buttons.
- `/config suggestions review_channel:#channel mod_log:#channel` configures both channels (administrators only).
- `/suggestions backlog` opens private category buttons (Netflix, YouTube Premium, K-Drama or Other), then a title-entry form. Administrators accept or deny in the review channel. Accepted entries appear in the backlog, while denied entries are recorded in the moderation log.
