// Known proposer accounts. They are the same on mainnet and testnet.
const VERIFIED_PROPOSERS = {
  ethm1z4f0lx5t3mwxq9799nlefpz7v0s0t0eed7w3w8: 'Peersyst',
};

/** Embed field with the proposer account and, when it is a known one, its verified name. */
function buildProposerField(address) {
  const name = Object.hasOwn(VERIFIED_PROPOSERS, address) ? VERIFIED_PROPOSERS[address] : null;
  return name
    ? { name: 'Verified proposer', value: `${address}\n${name}`, inline: true }
    : { name: 'Proposer', value: address || 'Unknown', inline: true };
}

module.exports = { buildProposerField };
