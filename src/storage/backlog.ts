import { SQL } from "bun";

export type BacklogCategory = "netflix" | "youtube" | "kdrama" | "other";
export type Suggestion = {
  id: string; guild: string; author_id: string; title: string; category: BacklogCategory;
  status: "pending" | "accepted" | "denied"; review_channel: string; review_message: string | null;
  moderator: string | null; log_message: string | null;
};
export type SuggestionConfig = { review_channel: string; mod_log_channel: string };

let connection: SQL | undefined;
let initialization: Promise<SQL> | undefined;

export function database(): Promise<SQL> {
  if (!initialization) {
    initialization = (async () => {
      const url = Bun.env.DATABASE_URL;
      if (!url) throw new Error("DATABASE_URL is required for persistent suggestions.");
      connection ??= new SQL(url);
      const db = connection;
      await db`CREATE TABLE IF NOT EXISTS backlog_suggestion_config (
        guild TEXT PRIMARY KEY, review_channel TEXT NOT NULL, mod_log_channel TEXT NOT NULL
      )`;
      await db`CREATE TABLE IF NOT EXISTS backlog_suggestions (
        id TEXT PRIMARY KEY, guild TEXT NOT NULL, author_id TEXT NOT NULL, title TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('netflix','youtube','kdrama','other')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','denied')),
        review_channel TEXT NOT NULL, review_message TEXT, moderator TEXT, log_message TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), decided_at TIMESTAMPTZ
      )`;
      await db.begin(async tx => {
        await tx`ALTER TABLE backlog_suggestions DROP CONSTRAINT IF EXISTS backlog_suggestions_category_check`;
        await tx`ALTER TABLE backlog_suggestions ADD CONSTRAINT backlog_suggestions_category_check CHECK (category IN ('netflix','youtube','kdrama','other'))`;
      });
      await db`CREATE UNIQUE INDEX IF NOT EXISTS backlog_suggestions_active_title
        ON backlog_suggestions (guild, category, LOWER(title)) WHERE status IN ('pending','accepted')`;
      await db`CREATE TABLE IF NOT EXISTS backlog_migrations (id TEXT PRIMARY KEY)`;
      await db.begin(async tx => {
        const [run] = await tx`INSERT INTO backlog_migrations (id) VALUES ('clear-test-suggestions-2026-12-24') ON CONFLICT DO NOTHING RETURNING id`;
        if (!run) return;
        const removed = await tx`DELETE FROM backlog_suggestions WHERE created_at <= TIMESTAMPTZ '2026-12-25 00:00:00+00' RETURNING id`;
        console.log("One-time test suggestion cleanup:", removed.length, "records removed");
      });
      return db;
    })().catch(error => { initialization = undefined; throw error; });
  }
  return initialization;
}

export async function getSuggestionConfig(guild: string): Promise<SuggestionConfig | undefined> {
  const db = await database();
  return (await db`SELECT review_channel, mod_log_channel FROM backlog_suggestion_config WHERE guild=${guild}`)[0] as SuggestionConfig | undefined;
}

export async function saveSuggestionConfig(guild: string, review: string, log: string) {
  const db = await database();
  await db`INSERT INTO backlog_suggestion_config (guild, review_channel, mod_log_channel)
    VALUES (${guild}, ${review}, ${log})
    ON CONFLICT (guild) DO UPDATE SET review_channel=EXCLUDED.review_channel, mod_log_channel=EXCLUDED.mod_log_channel`;
}

export async function approvedTitles(guild: string): Promise<Array<{title: string; category: BacklogCategory}>> {
  const db = await database();
  return await db`SELECT title, category FROM backlog_suggestions WHERE guild=${guild} AND status='accepted' ORDER BY decided_at, id` as Array<{title: string; category: BacklogCategory}>;
}
