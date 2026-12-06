export const serverConfig = {
  reset: {
    setupChannel: "bot-setup",
    confirmationTimeoutMs: 60_000,
    reason: "Owner requested reset",
  },
} as const;
