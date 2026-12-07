const { EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { formatHeight, setImmediateField } = require('../utils/upgradeFields');

const threadMapFile = path.resolve(__dirname, '../../threadMap.json');

// The end of the vote is part of the status update (notifyNewStatus).
// mainState is the state shown in the main message; without it, the field is removed.
const MESSAGES = {
  started: ({ upgradeHeight }) => ({
    title: '⚡ Immediate upgrade started',
    description:
      `The vote already has enough support, so the upgrade is set to run at block **${formatHeight(upgradeHeight)}**, ` +
      'ahead of its original height.\n\n' +
      'Validators: have the new binary staged in Cosmovisor before that block. ' +
      'Votes can still change until the block before the upgrade.',
    mainState: 'started',
  }),
  rescheduled: ({ upgradeHeight }) => ({
    title: '⏳ Immediate upgrade rescheduled',
    description: `The upgrade is now set to run at block **${formatHeight(upgradeHeight)}**.`,
    mainState: 'started',
  }),
  dropped: ({ originalHeight, isVoting }) => ({
    title: '↩️ Immediate upgrade cancelled',
    description:
      'The countdown ended without an early upgrade. The proposal follows the normal governance process' +
      (originalHeight ? `, with its original height **${formatHeight(originalHeight)}**.` : '.'),
    mainState: isVoting ? 'possible' : null,
  }),
  withdrawn: () => ({
    title: '↩️ Immediate upgrade cancelled',
    description: 'The proposal no longer exists on chain, so there is no upgrade.',
    mainState: null,
  }),
};

async function updateMainMessage(channel, messageId, state, height) {
  try {
    const message = await channel.messages.fetch(messageId);
    const [embed] = message.embeds;
    const updated = EmbedBuilder.from(embed).setFields(setImmediateField(embed.fields, state, height));
    await message.edit({ embeds: [updated] });
  } catch (error) {
    console.error(`Could not update main message ${messageId}:`, error.message);
  }
}

/**
 * Posts an immediate upgrade update in the proposal's thread and reflects it in the main
 * message. Returns whether the thread message was sent.
 */
async function notifyImmediateUpgrade(client, proposalId, type, data = {}) {
  try {
    const threadMap = JSON.parse(fs.readFileSync(threadMapFile, 'utf-8'));
    const { threadId, messageId } = threadMap[proposalId] || {};
    if (!threadId) throw new Error('no thread for this proposal');

    const channel = await client.channels.fetch(process.env.DISCORD_CHANNEL_ID);
    const thread = await channel.threads.fetch(threadId);
    const { title, description, mainState } = MESSAGES[type](data);
    const embed = new EmbedBuilder()
      .setTitle(`${title} - Proposal ${proposalId}`)
      .setDescription(description)
      .setColor('#FFAA00')
      .setFooter({ text: 'Immediate Upgrade Notification', iconURL: client.user.avatarURL() });

    await thread.send({ embeds: [embed] });
    console.log(`Immediate upgrade "${type}" sent for Proposal ${proposalId}.`);
    await updateMainMessage(channel, messageId, mainState, data.upgradeHeight);
    return true;
  } catch (error) {
    console.error(`Could not send immediate upgrade "${type}" for Proposal ${proposalId}:`, error.message);
    return false;
  }
}

module.exports = { notifyImmediateUpgrade };
