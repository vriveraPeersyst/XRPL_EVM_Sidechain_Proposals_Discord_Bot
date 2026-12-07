const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const PEERSYST = 'ethm1z4f0lx5t3mwxq9799nlefpz7v0s0t0eed7w3w8';
const OTHER = 'ethm19jrpj557aj5cu7fuktf9sc34f2juu3pk7zx2s0';

// The bot keeps its state next to src, so the tests run on a copy in a temporary folder.
const root = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-bot-'));
fs.cpSync(path.join(root, 'src'), path.join(dir, 'src'), { recursive: true });
fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
const stateFile = path.join(dir, 'immediateUpgrade.json');
const threadMapFile = path.join(dir, 'threadMap.json');

let server, routes, sent, main, client, track, validate, scrape, buildProposerField, canBeImmediateUpgrade;

const upgradeMessage = (name, height) => ({
  '@type': '/cosmos.upgrade.v1beta1.MsgSoftwareUpgrade',
  plan: { name, height },
});
const proposal = (overrides = {}) => ({
  id: '41',
  title: 'XRPL EVM v12.1.0',
  summary: 'Upgrade',
  status: 'PROPOSAL_STATUS_VOTING_PERIOD',
  proposer: PEERSYST,
  voting_end_time: '2027-01-15T10:00:00Z',
  messages: [upgradeMessage('v12.1.0', '9000')],
  ...overrides,
});
const setProposal = (p) => {
  routes['/cosmos/gov/v1/proposals/41'] = p && { proposal: p };
};
const setTimer = (height) => {
  routes['/xrplevm/fastupgrade/timer'] = { timer: height ? { proposal_id: '41', upgrade_height: height } : null };
};
const titles = () => sent.map((embed) => embed.title);
const field = (embed, prefix) => embed.fields.find(({ name }) => name.startsWith(prefix));

before(async () => {
  server = http.createServer((req, res) => {
    const body = routes[req.url];
    res.statusCode = typeof body === 'number' ? body : body ? 200 : 404;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(typeof body === 'object' ? body : {}));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const api = `http://127.0.0.1:${server.address().port}`;
  process.env.COSMOS_GOV_API_URL = `${api}/cosmos/gov/v1/proposals/`;
  process.env.COSMOS_VALIDATORS_API_URL = `${api}/validators`;
  process.env.COSMOS_STAKING_API_URL = `${api}/delegations/`;
  process.env.DISCORD_CHANNEL_ID = 'channel';

  track = require(path.join(dir, 'src/trackImmediateUpgrade'));
  validate = require(path.join(dir, 'src/validateProposals'));
  scrape = require(path.join(dir, 'src/utils/cosmosGovApi')).scrapeProposalData;
  ({ buildProposerField } = require(path.join(dir, 'src/utils/proposers')));
  ({ canBeImmediateUpgrade } = require(path.join(dir, 'src/utils/fastUpgradeApi')));
});

after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  sent = [];
  routes = {
    '/validators': { validators: [] },
    '/cosmos/gov/v1/proposals/41/votes': { votes: [] },
    '/xrplevm/fastupgrade/params': { params: { enabled: true, proposers: [PEERSYST], allow_prereleases: false } },
    '/cosmos/base/tendermint/v1beta1/node_info': { application_version: { version: '12.0.0' } },
  };
  setProposal(proposal());
  setTimer(null);
  fs.rmSync(stateFile, { force: true });
  fs.writeFileSync(threadMapFile, JSON.stringify({ 41: { threadId: 'thread', messageId: 'message' } }));

  main = {
    title: '[Voting] #41 - XRPL EVM v12.1.0',
    fields: [
      { name: 'Voting Ends:', value: '2027-01-15 10:00 UTC' },
      { name: 'Upgrade', value: 'v12.1.0 at block 9,000' },
      { name: '⚡ Immediate upgrade possible', value: 'x' },
    ],
  };
  const send = async ({ embeds }) => {
    sent.push(embeds[0].toJSON());
  };
  const channel = {
    threads: { fetch: async () => ({ send }) },
    messages: {
      fetch: async () => ({
        embeds: [main],
        edit: async ({ embeds }) => {
          main = embeds[0].toJSON();
        },
      }),
    },
    send: async (message) => {
      await send(message);
      return { id: 'message', startThread: async () => ({ id: 'thread', send, client }) };
    },
  };
  client = {
    user: { avatarURL: () => null },
    channels: { cache: new Map([['channel', channel]]), fetch: async () => channel },
  };
});

test('marks only the Peersyst account as verified', () => {
  assert.deepEqual(buildProposerField(PEERSYST), { name: 'Verified proposer', value: `${PEERSYST}\nPeersyst`, inline: true });
  assert.deepEqual(buildProposerField(OTHER), { name: 'Proposer', value: OTHER, inline: true });
});

test('eligibility follows the on-chain params and the running major', async () => {
  const plan = (name) => proposal({ messages: [upgradeMessage(name, '9000')] });
  assert.equal(await canBeImmediateUpgrade(proposal()), true);
  assert.equal(await canBeImmediateUpgrade(proposal({ proposer: OTHER })), false);
  assert.equal(await canBeImmediateUpgrade(plan('v13.0.0')), false);
  assert.equal(await canBeImmediateUpgrade(plan('v12.01.0')), false);
  assert.equal(await canBeImmediateUpgrade(plan('v12.1.0-rc.1')), false);
  const ibc = { ...upgradeMessage('v12.1.0', '9000'), '@type': '/ibc.core.client.v1.MsgIBCSoftwareUpgrade' };
  assert.equal(await canBeImmediateUpgrade(proposal({ messages: [ibc] })), false);
  assert.equal(await canBeImmediateUpgrade(proposal({ messages: [...proposal().messages, ibc] })), false);

  routes['/xrplevm/fastupgrade/params'].params.allow_prereleases = true;
  assert.equal(await canBeImmediateUpgrade(plan('v12.1.0-rc.1')), true);
  routes['/xrplevm/fastupgrade/params'] = 501;
  assert.equal(await canBeImmediateUpgrade(proposal()), false);
});

test('a new upgrade proposal shows the proposer, the plan and the immediate upgrade notice', async () => {
  await validate(client, {}, { 41: await scrape('41') });
  assert.deepEqual(
    sent[0].fields.map((field) => field.name),
    ['Verified proposer', 'Voting Ends:', 'Upgrade', '⚡ Immediate upgrade possible']
  );
  assert.equal(sent[0].fields[2].value, 'v12.1.0 at block 9,000');
});

test('does nothing before v12', async () => {
  routes['/xrplevm/fastupgrade/timer'] = 501;
  assert.equal(await track(client), false);
  assert.deepEqual(sent, []);
});

test('announces start, reschedule and early close once each', async () => {
  const known = { 41: await scrape('41') };
  setTimer('1150');
  assert.equal(await track(client), true);
  await track(client);
  assert.match(sent[0].description, /1,150/);
  setTimer('1160');
  await track(client);
  await track(client);
  assert.deepEqual(titles(), [
    '⚡ Immediate upgrade started - Proposal 41',
    '⏳ Immediate upgrade rescheduled - Proposal 41',
  ]);
  assert.match(field(main, '⚡ Immediate upgrade started').value, /1,160/);
  assert.equal(main.fields.length, 3);

  setTimer(null);
  setProposal(proposal({ status: 'PROPOSAL_STATUS_PASSED', messages: [upgradeMessage('v12.1.0', '1160')] }));
  assert.equal(await track(client), true);
  assert.equal(await track(client), false);
  const scraped = { 41: await scrape('41') };
  await validate(client, known, scraped);
  await validate(client, known, scraped);
  assert.deepEqual(titles().slice(2), ['Proposal 41 Status Update']);
  assert.equal(field(sent[2], '⚡').value, 'Voting closed early, upgrade at block 1,160');
  assert.match(main.title, /^\[Passed\]/);
  assert.equal(field(main, 'Upgrade').value, 'v12.1.0 at block 1,160');
  assert.ok(field(main, '⚡ Immediate upgrade approved'));
  assert.equal(main.fields.length, 3);
});

test('an early close that fails to execute is not announced as approved', async () => {
  const known = { 41: await scrape('41') };
  setProposal(proposal({ status: 'PROPOSAL_STATUS_FAILED', messages: [upgradeMessage('v12.1.0', '1150')] }));
  await validate(client, known, { 41: await scrape('41') });
  assert.deepEqual(titles(), ['Proposal 41 Status Update']);
  assert.match(field(sent[0], '⚡').value, /No upgrade is scheduled/);
  assert.ok(field(main, '⚡ Immediate upgrade failed'));
  assert.equal(field(main, 'Upgrade').value, 'v12.1.0 at block 9,000');
});

test('a normal end of the vote removes the immediate upgrade field', async () => {
  const known = { 41: await scrape('41') };
  setProposal(proposal({ status: 'PROPOSAL_STATUS_PASSED' }));
  await validate(client, known, { 41: await scrape('41') });
  assert.equal(field(sent[0], '⚡'), undefined);
  assert.equal(field(main, '⚡'), undefined);
  assert.equal(field(main, 'Upgrade').value, 'v12.1.0 at block 9,000');
});

test('announces a dropped timer with the original height, and a cancelled proposal', async () => {
  setTimer('1150');
  await track(client);
  setTimer(null);
  await track(client);
  assert.equal(titles()[1], '↩️ Immediate upgrade cancelled - Proposal 41');
  assert.match(sent[1].description, /9,000/);
  assert.ok(field(main, '⚡ Immediate upgrade possible'));

  setTimer('1300');
  await track(client);
  setTimer(null);
  setProposal(null);
  await track(client);
  assert.match(sent[3].description, /no longer exists/);
  assert.equal(field(main, '⚡'), undefined);
});

test('an API failure is not a dropped timer, and an unsent start is retried', async () => {
  fs.writeFileSync(threadMapFile, '{}');
  setTimer('1150');
  await track(client);
  assert.deepEqual(sent, []);
  fs.writeFileSync(threadMapFile, JSON.stringify({ 41: { threadId: 'thread' } }));
  await track(client);
  routes['/xrplevm/fastupgrade/timer'] = 503;
  assert.equal(await track(client), true);
  assert.deepEqual(titles(), ['⚡ Immediate upgrade started - Proposal 41']);
});
