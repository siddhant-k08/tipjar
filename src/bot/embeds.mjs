import { EmbedBuilder } from "discord.js";

export const EMBED_COLORS = {
  green: 0x22c55e,
  red: 0xef4444,
  amber: 0xf59e0b,
  blue: 0x3b82f6,
};

export function errorEmbed(title, description) {
  return new EmbedBuilder()
    .setColor(EMBED_COLORS.red)
    .setTitle(title)
    .setDescription(description)
    .setTimestamp();
}

export function registeredEmbed(userId, checksummedAddress) {
  return new EmbedBuilder()
    .setColor(EMBED_COLORS.green)
    .setTitle("Sepolia Address Registered")
    .setDescription(`Saved address for <@${userId}>.`)
    .addFields(
      { name: "Address", value: `\`${checksummedAddress}\`` },
      {
        name: "1Claw Allowlist Note",
        value:
          "Public address saved locally. Live tips require this address to be in the 1Claw agent's `tx_to_allowlist` guardrail (otherwise 1Claw returns 403).",
      }
    )
    .setTimestamp();
}

export function limitsEmbed(config) {
  const { guardrails, enableTx, cooldownMs } = config;
  return new EmbedBuilder()
    .setColor(EMBED_COLORS.blue)
    .setTitle("1Claw Tipjar Guardrails")
    .setDescription("Configured limits (read from local non-secret config; 0 1Claw API calls).")
    .addFields(
      { name: "Mode", value: enableTx ? "LIVE (Sepolia)" : "DRY RUN (ENABLE_TX!=true)", inline: true },
      { name: "Chain", value: guardrails.allowedChain, inline: true },
      { name: "User Cooldown", value: `${Math.round(cooldownMs / 1000)}s`, inline: true },
      { name: "Per-Tx Cap", value: `${guardrails.maxTxEth} ETH`, inline: true },
      { name: "Daily Cap", value: `${guardrails.dailyCapEth} ETH`, inline: true },
      { name: "Raw Digest Signing", value: guardrails.rawDigestSigning, inline: true },
      { name: "Recipient Allowlist", value: guardrails.allowlistNote }
    )
    .setTimestamp();
}

export function dryRunTipEmbed(senderId, targetId, address, amountEth, intentPayload) {
  return new EmbedBuilder()
    .setColor(EMBED_COLORS.amber)
    .setTitle("DRY RUN - Sepolia Tip Preview")
    .setDescription(
      `Tip from <@${senderId}> to <@${targetId}> was **not** broadcast because \`ENABLE_TX\` is not \`true\`.`
    )
    .addFields(
      { name: "Recipient", value: `\`${address}\``, inline: true },
      { name: "Amount", value: `${amountEth} ETH`, inline: true },
      { name: "Intent JSON", value: `\`\`\`json\n${JSON.stringify(intentPayload, null, 2)}\n\`\`\`` }
    )
    .setFooter({ text: "Set ENABLE_TX=true in .env to submit live Sepolia transactions via 1Claw" })
    .setTimestamp();
}

export function liveTipSuccessEmbed(senderId, targetId, address, amountEth, tx) {
  const txHash = tx?.tx_hash;
  const txId = tx?.id ?? "unknown";
  const status = tx?.status ?? "broadcast";
  const explorerUrl = txHash ? `https://sepolia.etherscan.io/tx/${txHash}` : null;

  return new EmbedBuilder()
    .setColor(EMBED_COLORS.green)
    .setTitle("Sepolia Tip Sent")
    .setDescription(`<@${senderId}> tipped <@${targetId}> **${amountEth} ETH** on Sepolia.`)
    .addFields(
      { name: "Recipient", value: `\`${address}\``, inline: true },
      { name: "Status", value: `\`${status}\``, inline: true },
      { name: "1Claw Tx ID", value: `\`${txId}\``, inline: true },
      {
        name: "Transaction",
        value: explorerUrl
          ? `[View on Sepolia Etherscan](${explorerUrl})\n\`${txHash}\``
          : "Submitted (no hash returned)",
      }
    )
    .setTimestamp();
}

export function guardrailRejectedEmbed(address, amountEth, reason) {
  return new EmbedBuilder()
    .setColor(EMBED_COLORS.red)
    .setTitle("1Claw Guardrail Rejection (403)")
    .setDescription("1Claw refused to sign this Sepolia transaction.")
    .addFields(
      { name: "Rejection Reason", value: reason },
      { name: "Recipient", value: `\`${address}\``, inline: true },
      { name: "Amount", value: `${amountEth} ETH`, inline: true }
    )
    .setTimestamp();
}
