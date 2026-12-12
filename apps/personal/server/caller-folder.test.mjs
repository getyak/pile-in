import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FederatedAgentUtility } from './federated-agent-utility.mjs';
import { createPersonalServer } from './index.mjs';
import { ProjectResources } from './project-resources.mjs';
import { readAgentProfile } from './agent-profiles.mjs';
import { CallerFolders } from './caller-folder.mjs';

const roomId = '!folder:test';
const owner = id => ({ ownerMxid: '@peer' + id + ':test', sourceDeviceId: 'DEVICE-' + id, sourceGeneration: 'generation-' + id });
const device = id => ({ deviceId: owner(id).sourceDeviceId, curveKey: 'curve-' + id, edKey: 'ed-' + id });
const channel = id => ({ roomId, peerMxid: owner(id).ownerMxid, state: 'verified', peerIdentityKey: 'identity-' + id,
  peerDeviceIds: [device(id).deviceId], deviceKeys: { [device(id).deviceId]: device(id) },
  membershipGeneration: 'a'.repeat(64), channelGeneration: '$accepted-channel' });

async function setup(t, live = false) {
  const root = await mkdtemp(join(tmpdir(), 'pile-folder-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const path = join(root, 'demo');
  await mkdir(join(path, 'src'), { recursive: true });
  const marker = randomUUID().slice(0, 8);
  const filename = join(path, 'src', 'note.md');
  await writeFile(filename, 'ALPHA ' + marker);
  await writeFile(join(path, '.env'), 'private');
  await writeFile(join(path, 'password.md'), 'sensitive');
  await writeFile(join(path, 'other.md'), 'api_key=TEST');
  await symlink(filename, join(path, 'alias.md'));
  await writeFile(join(root, 'outside.md'), 'private');
  await link(join(root, 'outside.md'), join(path, 'hard.md'));
  const peers = [], tools = [], failures = [];
  const deps = live ? { env: process.env, commands: { pi: process.env.PILE_LIVE_PI } } : {};
  const profile = live ? await readAgentProfile('pi', deps) : { agentId: 'pi', defaults: { provider: 'demo', model: 'demo', thinking: 'off' },
    models: [{ provider: 'demo', id: 'demo', reasoning: false }], providers: ['demo'], thinkingLevels: ['off'], version: 'test' };
  const configuration = live && process.env.PILE_PI_MODEL ? { modelMode: 'fixed', provider: process.env.PILE_PI_PROVIDER,
    model: process.env.PILE_PI_MODEL, thinking: process.env.PILE_PI_THINKING || 'off' } : {};
  const execute = async ({ callerTool }) => {
    assert.deepEqual((await callerTool('folder_list', {})).paths, ['src/note.md']);
    const name = (await callerTool('folder_search', { query: 'ALPHA' })).matches[0].path;
    const file = await callerTool('folder_read', { path: name });
    await callerTool('folder_propose_edit', { path: name, text: file.text.replace('ALPHA', 'BETA') });
    return { markdown: 'Ready for local review.' };
  };
  for (const i of [0, 1]) {
    const other = 1 - i, edge = channel(other);
    const publish = async receipt => {
      const { event, transactionId } = receipt;
      assert.equal(receipt.recipientDevice.deviceId, device(other).deviceId);
      assert.match(transactionId, /^[a-f0-9]{64}$/);
      assert.equal(event.version, 1);
      if (event.kind === 'folder' && !event.reply) tools.push(event.name);
      await peers[other].packet({ transactionId, kind: event.kind ?? 'receipt', event }).catch(error => { failures.push(error.code); throw error; });
      return { transactionId, eventId: 'olm:' + transactionId };
    };
    const utility = new FederatedAgentUtility({ publish, ...(!live && { piBindings: async () => new Map([['demo', 'fixture-proof']]) }) });
    const application = await createPersonalServer({ dataDir: join(root, 'peer' + i), port: 0, assistantManager: false,
      discoverLocalAgents: async () => ({ agents: [] }), localAgentDeps: deps,
      federatedAgentCalls: { ...utility.hostOptions(), ...(!live && { execute }) } });
    utility.attach(application);
    t.after(() => application.close());
    const self = owner(i);
    const scope = { ownerMxid: self.ownerMxid, peerMxid: edge.peerMxid, roomId };
    let sequence = 0;
    const renew = () => utility.command({ action: 'replace-authority', snapshot: { owner: self, sequence: ++sequence,
      observedAt: Date.now(), validUntil: Date.now() + 55_000, channels: [edge] } });
    await renew();
    const timer = setInterval(() => void renew(), 20000);
    t.after(() => clearInterval(timer));
    peers.push({ application, scope, command: command => utility.command({ owner: self, scope, ...command }),
      packet: (envelope, overrides = {}) => utility.command({ action: 'receive-device', packet: { owner: self,
        sender: { mxid: edge.peerMxid, identityKey: edge.peerIdentityKey, ...device(other) },
        envelope: { version: 1, roomId, membershipGeneration: edge.membershipGeneration, channelGeneration: edge.channelGeneration,
          transactionId: randomUUID(), createdAt: Date.now(), addressedTo: self.ownerMxid, ...envelope }, ...overrides } }) });
  }
  const [caller, host] = peers;
  const store = caller.application.store;
  const project = await new ProjectResources(store).add(path);
  store.put('agent_execution_project', { id: project.id, registration: randomUUID() });
  host.application.store.put('contact', { id: 'agent_pi', kind: 'agent', name: 'Pi', added: true, availability: 'ready',
    binding: { type: 'local', localAgentId: 'pi' }, configuration, profile });
  await host.command({ action: 'save-directory', input: { expectedVersion: 0, selections: [{ agentId: 'agent_pi', skillIds: [] }] } });
  const { folderAgents, ...directory } = await host.command({ action: 'directory', withFolderSupport: true });
  assert.equal(folderAgents.length, 1);
  await caller.packet({ kind: 'directory', ownerReadable: true, directory, folderAgents });
  const card = (await caller.command({ action: 'device-view' })).cards[0];
  assert.equal(card.callerFolder, true);
  const { targetKey, publicationId } = card;
  const offer = await caller.command({ action: 'device-folder-offer', projectId: project.id, targetKey });
  assert.equal(offer.count, 1);
  const requestId = randomUUID();
  const input = { requestId, targetKey, publicationId, ownerReadable: true, folderToken: offer.token,
    purpose: 'Use folder_list, folder_search for ALPHA, then folder_read. Use folder_propose_edit to replace only ALPHA with BETA, preserving the exact suffix. Reply briefly.' };
  const delivery = await caller.command({ action: 'prepare-device-call', input });
  assert.equal(delivery.envelope.kind, 'folder-call');
  assert(!JSON.stringify(delivery).includes(path) && !JSON.stringify(delivery).includes(marker));
  await caller.command({ action: 'device-call-sent', requestId });
  const view = async () => (await caller.command({ action: 'device-view', targetKey })).outgoing[0];
  const review = (choice, draftId) => caller.command({ action: 'device-folder-review', targetKey, requestId, choice, draftId });
  const run = async () => {
    const request = await host.packet(delivery.envelope);
    assert.equal(request.state, 'pending');
    const approval = (await host.command({ action: 'device-view' })).requests.find(item => item.id === request.id);
    assert.equal(approval.callerFolder, true);
    assert.equal(approval.workspaceChoices, undefined);
    await host.command({ action: 'decide', requestKey: request.id, decision: { action: 'allow', version: request.version, duration: 'once' } });
    await host.application.worker.promise;
    await host.application.federatedAgentHost.flush();
    assert.deepEqual(failures, []);
    if (live) {
      const runs = host.application.store.list('thread').flatMap(t => t.runs);
      console.log('Pi live', configuration.model || profile.defaults.model, 'tools', tools, 'status', runs.map(r => [r.status, r.error?.code, r.errorCode]));
    }
    return view();
  };
  return { caller, host, delivery, project, run, review, filename, marker, store, view, input, tools };
}

for (const live of [false, true]) test(live ? 'real Pi reads a caller snapshot and proposes a reviewed edit' : 'two isolated peers route tools and apply a versioned edit only after review',
  { skip: process.platform === 'win32' || (live && !process.env.PILE_LIVE_PI), timeout: 135000 }, async t => {
    const f = await setup(t, live);
    const result = await f.run();
    assert.equal(result.state, 'succeeded');
    assert(f.tools.includes('folder_read') && f.tools.includes('folder_propose_edit'));
    const [draft] = result.folder.drafts;
    assert.equal(draft.after, 'BETA ' + f.marker);
    assert.equal(await readFile(f.filename, 'utf8'), 'ALPHA ' + f.marker);
    await f.review('apply', draft.id);
    assert.equal(await readFile(f.filename, 'utf8'), 'BETA ' + f.marker);
    await assert.rejects(f.review('apply', draft.id));
    await f.review('stop');
    assert.equal((await f.view()).folder.active, false);
  });

test('denies unverified, cross-device and out-of-scope requests and protects newer local contents',
  { skip: process.platform === 'win32' }, async t => {
    const f = await setup(t);
    const { targetKey, requestId, publicationId } = f.input;
    const event = { version: 1, kind: 'folder', nonce: randomUUID(), name: 'folder_read', args: { path: '../outside.md' }, publicationId, requestId };
    await assert.rejects(f.host.packet(f.delivery.envelope, { friendshipOnly: true }));
    await assert.rejects(f.caller.packet({ kind: 'folder', event }, { friendshipOnly: true }));
    await assert.rejects(f.caller.packet({ kind: 'folder', event }, { sender: { ...device(1), curveKey: 'wrong', mxid: owner(1).ownerMxid, identityKey: 'identity-1' } }));
    await assert.rejects(f.caller.packet({ kind: 'folder', event: { ...event, requestId: randomUUID() } }));
    await assert.rejects(f.caller.command({ action: 'prepare-device-call', input: { ...f.input, requestId: randomUUID() } }));
    await assert.rejects(f.caller.command({ action: 'device-folder-review', requestId, targetKey, choice: 'apply', draftId: randomUUID() }));
    const result = await f.run();
    await writeFile(f.filename, 'NEWER');
    await assert.rejects(f.review('apply', result.folder.drafts[0].id), { code: 'folder_changed' });
    assert.equal(await readFile(f.filename, 'utf8'), 'NEWER');
    await f.review('dismiss', result.folder.drafts[0].id);
    assert.deepEqual((await f.view()).folder.drafts, []);
  });

test('one-use local approval is bound to exact scope, expires, and cannot follow a replaced registration',
  { skip: process.platform === 'win32' }, async t => {
    const f = await setup(t);
    let time = 0;
    const folders = new CallerFolders(f.store, () => time);
    const call = { id: randomUUID(), scopeKey: 'scope' };
    const offer = () => folders.offer(f.project.id, owner(0).ownerMxid, call.scopeKey, 'target');
    const grant = offer();
    assert.throws(() => folders.accept(grant.token, call, 'another'));
    assert.throws(() => folders.accept(grant.token, { ...call, scopeKey: 'changed' }, 'target'));
    folders.accept(grant.token, call, 'target');
    assert.throws(() => folders.accept(grant.token, call, 'target'));
    const tool = (name, args) => folders.execute(call, { name, args, nonce: randomUUID() });
    for (const path of ['.env', 'alias.md', 'hard.md', '../outside.md', 'password.md', 'other.md', '/etc/hosts'])
      assert.throws(() => tool('folder_read', { path }));
    const path = 'src/note.md';
    assert.throws(() => tool('folder_propose_edit', { path, text: 'before read' }));
    assert.throws(() => tool('run_command', {}));
    assert.equal(tool('folder_read', { path }).text, 'ALPHA ' + f.marker);
    time += 900001;
    assert.throws(() => tool('folder_read', { path }));
    const second = offer();
    folders.accept(second.token, call, 'target');
    f.store.put('agent_execution_project', { id: f.project.id, registration: randomUUID() });
    assert.throws(() => tool('folder_read', { path }));
  });

test('later receipts cannot reopen caller file access after any terminal state', { skip: process.platform === 'win32' }, async t => {
  for (const state of ['succeeded', 'denied', 'failed', 'unknown']) {
    const f = await setup(t);
    const { requestId, publicationId } = f.input;
    const receipt = (state, requestVersion) => f.caller.packet({ kind: 'receipt', event: { version: 1, requestId, publicationId, state, requestVersion } });
    await receipt(state, 10);
    await receipt(state === 'denied' ? 'pending' : 'running', 11);
    assert.equal((await f.view()).state, state);
    await assert.rejects(f.caller.packet({ kind: 'folder', event: { version: 1, kind: 'folder', requestId, publicationId,
      name: 'folder_read', args: { path: 'src/note.md' }, nonce: randomUUID() } }), { code: 'agent_call_access_changed' });
  }
});
