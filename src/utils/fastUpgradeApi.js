// Client for x/fastupgrade, the xrplevm/node v12 module behind immediate upgrades.
// https://github.com/xrplevm/node/blob/main/x/fastupgrade/README.md
const axios = require('axios');
require('dotenv').config();

const TIMEOUT_MS = 10_000;
const SOFTWARE_UPGRADE = '/cosmos.upgrade.v1beta1.MsgSoftwareUpgrade';
const NUMBER = '(?:0|[1-9]\\d*)';
const RELEASE = new RegExp(`^v(${NUMBER})\\.${NUMBER}\\.${NUMBER}$`);
const PRERELEASE_ID = `(?:${NUMBER}|\\d*[A-Za-z-][0-9A-Za-z-]*)`;
const PRERELEASE = new RegExp(
  `^v(${NUMBER})\\.${NUMBER}\\.${NUMBER}-${PRERELEASE_ID}(?:\\.${PRERELEASE_ID})*$`
);

// COSMOS_GOV_API_URL is "<REST root>/cosmos/gov/v1/proposals/"
function restRoot() {
  return (process.env.COSMOS_GOV_API_URL || '').split('/cosmos/gov/')[0];
}

async function get(path) {
  const { data } = await axios.get(`${restRoot()}${path}`, { timeout: TIMEOUT_MS });
  return data;
}

/** GET on the module. Returns null on chains that do not have it yet (before v12). */
async function getFromModule(path) {
  try {
    return await get(`/xrplevm/fastupgrade/${path}`);
  } catch (error) {
    if ([404, 501].includes(error.response?.status)) return null;
    throw error;
  }
}

/** Running timer as { proposalId, upgradeHeight }, or null. Throws if the API fails. */
async function getTimer() {
  const timer = (await getFromModule('timer'))?.timer;
  return timer
    ? { proposalId: String(timer.proposal_id), upgradeHeight: String(timer.upgrade_height) }
    : null;
}

/** Plan of a software upgrade proposal (either message type), or null. */
function getUpgradePlan(messages = []) {
  const plan = messages.find((message) => message.plan?.name)?.plan;
  return plan ? { name: plan.name, height: String(plan.height) } : null;
}

function planMajor(name, allowPrereleases) {
  const match = RELEASE.exec(name) || (allowPrereleases && PRERELEASE.exec(name));
  return match ? match[1] : null;
}

/**
 * Whether a proposal can become an immediate upgrade. The chain has the last word: it also
 * compares the plan with the last completed upgrade, which has no REST endpoint, so here
 * only the major of the running node is compared.
 */
async function canBeImmediateUpgrade({ proposer, messages = [] }) {
  if (messages.length !== 1 || messages[0]['@type'] !== SOFTWARE_UPGRADE) return false;
  try {
    const params = (await getFromModule('params'))?.params;
    if (!params?.enabled || !params.proposers?.includes(proposer)) return false;

    const major = planMajor(messages[0].plan?.name, params.allow_prereleases);
    if (major === null) return false;

    const nodeInfo = await get('/cosmos/base/tendermint/v1beta1/node_info');
    const running = /^v?(\d+)\./.exec(nodeInfo.application_version?.version || '');
    return running?.[1] === major;
  } catch (error) {
    console.error('Error checking immediate upgrade eligibility:', error.message);
    return false;
  }
}

// Chain decimals ("0.667000000000000000") as integers, to compare them without rounding
const ONE = 10n ** 18n;
function parseDecimal(value) {
  const [integer, fraction = ''] = value.split('.');
  return BigInt(integer + fraction.padEnd(18, '0').slice(0, 18));
}

/** Gov's own tally rules (cosmos-sdk x/gov/keeper/tally.go). */
function tallyPasses({ yes, abstain, no, veto }, bonded, { quorum, threshold, vetoThreshold }) {
  const total = yes + abstain + no + veto;
  return (
    total > abstain &&
    total * ONE >= quorum * bonded &&
    veto * ONE <= vetoThreshold * total &&
    yes * ONE > threshold * (total - abstain)
  );
}

/**
 * Yes votes left to start the countdown of an immediate upgrade, counting only validators
 * that have not voted: 0 if there are enough, Infinity if some votes would have to change.
 * Returns null when it does not apply: not eligible, countdown already running, another
 * upgrade scheduled, or validators with different voting power.
 */
async function getYesVotesLeft(proposal) {
  if (proposal.state !== 'PROPOSAL_STATUS_VOTING_PERIOD' || !(await canBeImmediateUpgrade(proposal))) return null;
  try {
    const [timer, { plan }, { tally }, { params }, { validators }] = await Promise.all([
      getTimer(),
      get('/cosmos/upgrade/v1beta1/current_plan'),
      get(`/cosmos/gov/v1/proposals/${proposal.number}/tally`),
      get('/cosmos/gov/v1/params/tallying'),
      get('/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=500'),
    ]);
    const powers = validators.map((validator) => BigInt(validator.tokens));
    if (timer || plan || !powers.length || powers.some((power) => power !== powers[0])) return null;

    const bonded = powers[0] * BigInt(powers.length);
    const votes = {
      yes: BigInt(tally.yes_count),
      abstain: BigInt(tally.abstain_count),
      no: BigInt(tally.no_count),
      veto: BigInt(tally.no_with_veto_count),
    };
    const rules = {
      quorum: parseDecimal(params.quorum),
      threshold: parseDecimal(proposal.expedited ? params.expedited_threshold : params.threshold),
      vetoThreshold: parseDecimal(params.veto_threshold),
    };
    const pending = (bonded - votes.yes - votes.abstain - votes.no - votes.veto) / powers[0];
    for (let left = 0n; left <= pending; left++) {
      if (tallyPasses({ ...votes, yes: votes.yes + left * powers[0] }, bonded, rules)) return Number(left);
    }
    return Infinity;
  } catch (error) {
    console.error(`Error counting the Yes votes left for Proposal ${proposal.number}:`, error.message);
    return null;
  }
}

/** Current status and plan of a proposal, or null if it no longer exists (cancelled). */
async function getProposal(proposalId) {
  try {
    const { proposal } = await get(`/cosmos/gov/v1/proposals/${proposalId}`);
    return { state: proposal.status, plan: getUpgradePlan(proposal.messages) };
  } catch (error) {
    if (error.response?.status === 404) return null;
    throw error;
  }
}

module.exports = { getTimer, getUpgradePlan, canBeImmediateUpgrade, getYesVotesLeft, getProposal };
