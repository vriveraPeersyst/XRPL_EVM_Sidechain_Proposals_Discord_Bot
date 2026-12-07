const { EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');

const threadMapFile = path.resolve(__dirname, '../../threadMap.json');

const formatHeight = (height) => Number(height).toLocaleString('en-US');

const MESSAGES = {
  started: ({ upgradeHeight }) => ({
    title: '⚡ Immediate upgrade started',
    description:
      `The vote already has enough support, so the upgrade is set to run at block **${formatHeight(upgradeHeight)}**, ` +
      'ahead of its original height.\n\n' +
      'Validators: have the new binary staged in Cosmovisor before that block. ' +
      'Votes can still change until the block before the upgrade.',
  }),
  rescheduled: ({ upgradeHeight }) => ({
    title: '⏳ Immediate upgrade rescheduled',
    description: `The upgrade is now set to run at block **${formatHeight(upgradeHeight)}**.`,
  }),
  dropped: ({ originalHeight }) => ({
    title: '↩️ Immediate upgrade cancelled',
    description:
      'The countdown ended without an early upgrade. The proposal follows the normal governance process' +
      (originalHeight ? `, with its original height **${formatHeight(originalHeight)}**.` : '.'),
  }),
  withdrawn: () => ({
    title: '↩️ Immediate upgrade cancelled',
    description: 'The proposal no longer exists on chain, so there is no upgrade.',
  }),
  closedEarly: ({ upgradeHeight }) => ({
    title: '✅ Immediate upgrade approved',
    description: `Voting closed early. The upgrade runs at block **${formatHeight(upgradeHeight)}**.`,
  }),
  failed: () => ({
    title: '🛑 Immediate upgrade failed',
    description: 'Voting closed early, but the proposal failed to execute. No upgrade is scheduled.',
  }),
};

/** Posts an immediate upgrade update in the proposal's thread. Returns whether it was sent. */
async function notifyImmediateUpgrade(client, proposalId, type, data = {}) {
  try {
    const threadMap = JSON.parse(fs.readFileSync(threadMapFile, 'utf-8'));
    const threadId = threadMap[proposalId]?.threadId;
    if (!threadId) throw new Error('no thread for this proposal');

    const channel = await client.channels.fetch(process.env.DISCORD_CHANNEL_ID);
    const thread = await channel.threads.fetch(threadId);
    const { title, description } = MESSAGES[type](data);
    const embed = new EmbedBuilder()
      .setTitle(`${title} - Proposal ${proposalId}`)
      .setDescription(description)
      .setColor('#FFAA00')
      .setFooter({ text: 'Immediate Upgrade Notification', iconURL: client.user.avatarURL() });

    await thread.send({ embeds: [embed] });
    console.log(`Immediate upgrade "${type}" sent for Proposal ${proposalId}.`);
    return true;
  } catch (error) {
    console.error(`Could not send immediate upgrade "${type}" for Proposal ${proposalId}:`, error.message);
    return false;
  }
}

module.exports = { notifyImmediateUpgrade };
