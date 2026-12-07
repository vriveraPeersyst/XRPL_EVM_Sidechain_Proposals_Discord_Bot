// Upgrade fields of the main message of a proposal
const UPGRADE = 'Upgrade';
const IMMEDIATE = '⚡ Immediate upgrade';

const formatHeight = (height) => Number(height).toLocaleString('en-US');

const upgradeField = ({ name, height }) => ({
  name: UPGRADE,
  value: `${name} at block ${formatHeight(height)}`,
  inline: false,
});

const IMMEDIATE_FIELDS = {
  possible: () =>
    'If the vote gets enough support early, the upgrade can run before that block. ' +
    'Validators: stage the new binary in Cosmovisor before voting.',
  started: (height) =>
    `Set to run at block **${formatHeight(height)}** instead. Votes can still change until the block before it.`,
  approved: () => 'Voting closed early.',
  failed: () => 'Voting closed early, but the proposal failed to execute. No upgrade is scheduled.',
};

const immediateField = (state, height) => ({
  name: `${IMMEDIATE} ${state}`,
  value: IMMEDIATE_FIELDS[state](height),
  inline: false,
});

/** Replaces the immediate upgrade field. Without a state, it only removes it. */
function setImmediateField(fields, state, height) {
  const others = fields.filter((field) => !field.name.startsWith(IMMEDIATE));
  return state ? [...others, immediateField(state, height)] : others;
}

/** Replaces the plan shown in the upgrade field, if there is one. */
function setUpgradeField(fields, plan) {
  return fields.map((field) => (field.name === UPGRADE ? upgradeField(plan) : field));
}

/** Field for the vote messages, or none when yesVotesLeft is null. See getYesVotesLeft. */
function yesVotesLeftFields(yesVotesLeft) {
  if (yesVotesLeft === null) return [];
  let value = `**${yesVotesLeft}** more Yes ${yesVotesLeft === 1 ? 'vote' : 'votes'} needed to start the countdown.`;
  if (yesVotesLeft === 0) value = 'Enough Yes votes. The countdown starts at the next on-chain check.';
  if (yesVotesLeft === Infinity) value = 'The remaining votes are not enough to start the countdown: some votes would have to change.';
  return [{ name: IMMEDIATE, value, inline: false }];
}

module.exports = {
  formatHeight,
  upgradeField,
  immediateField,
  setImmediateField,
  setUpgradeField,
  yesVotesLeftFields,
};
