import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig, loadDotEnv } from "./config.mjs";
import { createCommandHandler, slashCommandDefinitions } from "./bot/commands.mjs";
import { OneClawClient } from "./services/oneclaw.mjs";
import { AddressStore } from "./services/store.mjs";
import { log, printBanner } from "./utils/logger.mjs";
import { maskSecret, redact } from "./utils/redact.mjs";

async function main() {
  printBanner();
  loadDotEnv();

  let config;
  try {
    config = loadConfig();
  } catch (err) {
    log.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  log.info(`1Claw base URL: ${config.oneclaw.baseUrl}`);
  log.info(`Agent ID: ${config.oneclaw.agentId}`);
  log.info(`Vault ID: ${config.oneclaw.vaultId}`);
  log.info(`API Key: ${maskSecret(config.oneclaw.apiKey)}`);
  log.info(`Execution mode: ${config.enableTx ? "LIVE (Sepolia ENABLE_TX=true)" : "DRY RUN (default)"}`);

  const oneclaw = new OneClawClient(config.oneclaw);
  let statsPrinted = false;
  const printStatsOnce = () => {
    if (statsPrinted) return;
    statsPrinted = true;
    oneclaw.printStats();
  };

  process.on("exit", printStatsOnce);

  const store = new AddressStore(config.dataFile);
  await store.load();
  log.info(`Loaded ${store.records.size} registered address(es) from ${config.dataFile}`);

  log.info(`Fetching Discord bot token from 1Claw vault (${config.oneclaw.discordSecretPath})...`);
  const discordToken = await oneclaw.getSecret(config.oneclaw.discordSecretPath);
  log.success(`Discord bot token loaded and cached in memory (${maskSecret(discordToken)})`);

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  const handleInteraction = createCommandHandler({ config, store, oneclaw });

  client.once(Events.ClientReady, async (readyClient) => {
    log.success(`Logged in to Discord as ${readyClient.user.tag}`);
    try {
      if (config.guildId) {
        await readyClient.application.commands.set(slashCommandDefinitions, config.guildId);
        log.success(`Synced slash commands to guild ${config.guildId}`);
      } else {
        await readyClient.application.commands.set(slashCommandDefinitions);
        log.success("Synced global slash commands (may take a few minutes to propagate)");
      }
    } catch (err) {
      log.error(`Failed to sync slash commands: ${redact(err)}`);
    }
  });

  client.on(Events.InteractionCreate, handleInteraction);

  const shutdown = async (signal) => {
    log.info(`Received ${signal}, shutting down...`);
    try {
      await client.destroy();
    } finally {
      printStatsOnce();
      process.exit(0);
    }
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  await client.login(discordToken);
}

main().catch((err) => {
  log.error(`Fatal startup error: ${redact(err)}`);
  process.exit(1);
});
