import { SlashCommandBuilder } from "discord.js";
import { validateChecksumAddress } from "../crypto/eip55.mjs";
import { log } from "../utils/logger.mjs";
import { redact } from "../utils/redact.mjs";
import {
  dryRunTipEmbed,
  errorEmbed,
  guardrailRejectedEmbed,
  limitsEmbed,
  liveTipSuccessEmbed,
  registeredEmbed,
} from "./embeds.mjs";

export const slashCommandDefinitions = [
  new SlashCommandBuilder()
    .setName("register")
    .setDescription("Register your EIP-55 checksummed Sepolia address for tips")
    .addStringOption((opt) =>
      opt.setName("address").setDescription("Checksummed EVM address (0x...)").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("tip")
    .setDescription("Send a Sepolia testnet tip to a registered user via 1Claw Intents")
    .addUserOption((opt) =>
      opt.setName("user").setDescription("Recipient Discord user").setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName("amount").setDescription("Tip amount in ETH (e.g. 0.0005)").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("limits")
    .setDescription("Show configured Sepolia tip guardrails and execution mode"),
].map((cmd) => cmd.toJSON());

/**
 * Validates a positive decimal ETH amount string without floating-point rounding drift.
 * @param {string} raw
 * @returns {{ valid: true, value: string } | { valid: false, reason: string }}
 */
export function validateEthAmount(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return {
      valid: false,
      reason: "Amount must be a positive decimal number in ETH (for example: 0.0005).",
    };
  }
  const [, frac = ""] = trimmed.split(".");
  if (frac.length > 18) {
    return { valid: false, reason: "ETH amount cannot have more than 18 decimal places." };
  }
  if (/^0+(\.0+)?$/.test(trimmed)) {
    return { valid: false, reason: "Amount must be greater than 0 ETH." };
  }
  return { valid: true, value: trimmed.replace(/^0+(?=\d)/, "") };
}

/**
 * Creates the command router for /register, /tip, and /limits.
 * @param {{ config: any, store: any, oneclaw: any, cooldowns?: Map<string, number>, nowFn?: () => number }} deps
 */
export function createCommandHandler({
  config,
  store,
  oneclaw,
  cooldowns = new Map(),
  nowFn = () => Date.now(),
}) {
  async function handleRegister(interaction) {
    const rawAddress = interaction.options.getString("address", true);
    const check = validateChecksumAddress(rawAddress);
    if (!check.valid) {
      await interaction.reply({
        embeds: [errorEmbed("Address Registration Rejected", check.reason)],
        ephemeral: true,
      });
      return;
    }

    await store.set(interaction.user.id, check.checksummed, interaction.user.username);
    log.info(`Registered Sepolia address for @${interaction.user.username}: ${check.checksummed}`);
    await interaction.reply({
      embeds: [registeredEmbed(interaction.user.id, check.checksummed)],
      ephemeral: true,
    });
  }

  async function handleLimits(interaction) {
    await interaction.reply({ embeds: [limitsEmbed(config)] });
  }

  async function handleTip(interaction) {
    const targetUser = interaction.options.getUser("user", true);
    const rawAmount = interaction.options.getString("amount", true);

    if (targetUser.bot) {
      await interaction.reply({
        embeds: [errorEmbed("Tip Rejected", "Cannot send tips to bot accounts.")],
        ephemeral: true,
      });
      return;
    }

    const amountCheck = validateEthAmount(rawAmount);
    if (!amountCheck.valid) {
      await interaction.reply({
        embeds: [errorEmbed("Invalid Tip Amount", amountCheck.reason)],
        ephemeral: true,
      });
      return;
    }

    const now = nowFn();
    const lastUsed = cooldowns.get(interaction.user.id);
    if (lastUsed !== undefined && now - lastUsed < config.cooldownMs) {
      const remainingSec = Math.ceil((config.cooldownMs - (now - lastUsed)) / 1000);
      await interaction.reply({
        embeds: [
          errorEmbed(
            "Cooldown Active",
            `Please wait **${remainingSec}s** before sending another \`/tip\` (per-user cooldown: ${Math.round(
              config.cooldownMs / 1000
            )}s).`
          ),
        ],
        ephemeral: true,
      });
      return;
    }

    const registration = store.get(targetUser.id);
    if (!registration) {
      await interaction.reply({
        embeds: [
          errorEmbed(
            "Recipient Not Registered",
            `<@${targetUser.id}> has not registered a Sepolia address yet. Ask them to run \`/register <address>\` first.`
          ),
        ],
      });
      return;
    }

    cooldowns.set(interaction.user.id, now);
    const intentPayload = oneclaw.buildSepoliaIntentPayload(registration.address, amountCheck.value);

    if (!config.enableTx) {
      log.info(
        `DRY RUN tip: ${interaction.user.username} -> ${targetUser.username} (${amountCheck.value} ETH -> ${registration.address})`
      );
      await interaction.reply({
        embeds: [
          dryRunTipEmbed(
            interaction.user.id,
            targetUser.id,
            registration.address,
            amountCheck.value,
            intentPayload
          ),
        ],
      });
      return;
    }

    await interaction.deferReply();
    const result = await oneclaw.submitSepoliaTip(registration.address, amountCheck.value);

    if (result.ok) {
      log.success(
        `Tip submitted via 1Claw: ${amountCheck.value} ETH to ${registration.address} ` +
          `(status=${result.tx?.status ?? "broadcast"}, tx_hash=${result.tx?.tx_hash ?? "n/a"})`
      );
      await interaction.editReply({
        embeds: [
          liveTipSuccessEmbed(
            interaction.user.id,
            targetUser.id,
            registration.address,
            amountCheck.value,
            result.tx
          ),
        ],
      });
      return;
    }

    if (result.status === 403) {
      log.warn(`1Claw guardrail rejected tip (403): ${result.reason}`);
      await interaction.editReply({
        embeds: [guardrailRejectedEmbed(registration.address, amountCheck.value, result.reason)],
      });
      return;
    }

    log.error(`1Claw Intents API error (${result.status}): ${result.reason}`);
    await interaction.editReply({
      embeds: [errorEmbed(`1Claw Intents Error (${result.status})`, redact(result.reason))],
    });
  }

  return async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand()) return;

    try {
      if (interaction.commandName === "register") {
        await handleRegister(interaction);
      } else if (interaction.commandName === "tip") {
        await handleTip(interaction);
      } else if (interaction.commandName === "limits") {
        await handleLimits(interaction);
      }
    } catch (err) {
      log.error(`Command /${interaction.commandName} failed: ${redact(err)}`);
      const fallback = errorEmbed(
        "Unexpected Error",
        "An internal error occurred while processing the command. Check bot logs."
      );
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ embeds: [fallback] }).catch(() => {});
      } else {
        await interaction.reply({ embeds: [fallback], ephemeral: true }).catch(() => {});
      }
    }
  };
}
