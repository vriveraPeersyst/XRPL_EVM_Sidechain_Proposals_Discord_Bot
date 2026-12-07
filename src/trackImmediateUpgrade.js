const fs = require('fs');
const path = require('path');
const { getTimer, getProposal } = require('./utils/fastUpgradeApi');
const { notifyImmediateUpgrade } = require('./handlers/notifyImmediateUpgrade');

// Last announced timer: { proposalId, upgradeHeight, originalHeight }. Survives restarts.
const stateFile = path.resolve(__dirname, '../immediateUpgrade.json');

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
  } catch {
    return null;
  }
}

function saveState(state) {
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}

/** Announces why a timer is gone. An early close is announced by the status update. */
async function announceEnd(client, { proposalId, originalHeight }) {
  const proposal = await getProposal(proposalId);
  if (!proposal) {
    await notifyImmediateUpgrade(client, proposalId, 'withdrawn');
  } else if (proposal.plan?.height === originalHeight) {
    const isVoting = proposal.state === 'PROPOSAL_STATUS_VOTING_PERIOD';
    await notifyImmediateUpgrade(client, proposalId, 'dropped', { originalHeight, isVoting });
  }
}

/**
 * Compares the on-chain timer with the last announced one and posts what changed.
 * Returns true while a timer is running or has just ended.
 */
async function trackImmediateUpgrade(client) {
  const previous = loadState();
  try {
    const timer = await getTimer();

    if (previous && previous.proposalId !== timer?.proposalId) {
      await announceEnd(client, previous);
      saveState(null);
    }

    if (timer && previous?.proposalId !== timer.proposalId) {
      const originalHeight = (await getProposal(timer.proposalId))?.plan?.height;
      // Saved only once announced: a new proposal may not have its thread yet.
      if (await notifyImmediateUpgrade(client, timer.proposalId, 'started', timer)) {
        saveState({ ...timer, originalHeight });
      }
    } else if (timer && previous.upgradeHeight !== timer.upgradeHeight) {
      if (await notifyImmediateUpgrade(client, timer.proposalId, 'rescheduled', timer)) {
        saveState({ ...previous, ...timer });
      }
    }
    return Boolean(timer || previous);
  } catch (error) {
    console.error('Error tracking immediate upgrades:', error.message);
    return Boolean(previous);
  }
}

module.exports = trackImmediateUpgrade;
