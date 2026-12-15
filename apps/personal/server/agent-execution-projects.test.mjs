import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PersonalStore } from './store.mjs';
import { test } from 'node:test';
import { createPersonalServer } from './index.mjs';

const detected = { agents: [{ id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' },
  execution: { supported: true }, profile: { agentId: 'codex', defaults: { provider: 'openai', model: 'fixture', thinking: 'low' },
    providers: ['openai'], models: [], thinkingLevels: ['low'], version: 'fixture' } }] };

async function fixture(t, backend = 'codex', options = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'agentroom-execution-project-')));
  const projects = { first: join(root, 'first'), second: join(root, 'second') };
  await Promise.all(Object.values(projects).map(path => mkdir(path)));
  const executions = [], changes = new EventEmitter();
  const app = await createPersonalServer({ dataDir: join(root, 'app'), port: 0, localExecutionProjects: true,
    discoverLocalAgents: async () => backend === 'codex' ? detected : { agents: [{ ...detected.agents[0],
      id: backend, name: backend, profile: { ...detected.agents[0].profile, agentId: backend,
        models: [{ provider: 'openai', id: 'fixture', reasoning: true, thinkingLevels: ['low'] }] } }] },
    autoGroupNetwork: false,
    executeLocalAgent: async request => {
      const child = spawnSync(process.execPath, ['-p', 'process.cwd()'], { cwd: request.workspace, encoding: 'utf8' });
      assert.equal(child.status, 0);
      let projectRead;
      if (backend === 'claude') {
        const response = await fetch(request.toolSession.endpoint, { method: 'POST',
          headers: { authorization: `Bearer ${request.toolSession.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'project_read', arguments: { path: 'README.md' }, callId: 'project-read' }) });
        projectRead = await response.json();
      }
      executions.push({ ...request, childDirectory: child.stdout.trim(), projectRead });
      return { markdown: 'Result' };
    },
    ...options, onChange: () => changes.emit('change') });
  await app.listen();
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  let sequence = 0;
  const request = async (path, body) => {
    const reply = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`, {
      method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify({ clientId: `execution-test-${++sequence}`, ...body }) : undefined,
    });
    return { status: reply.status, body: await reply.json() };
  };
  const api = async (path, body) => {
    const reply = await request(path, body);
    assert.ok(reply.status < 300, JSON.stringify(reply));
    return reply.body;
  };
  await api('/contacts');
  const contact = await api('/contacts', { kind: 'agent', name: 'Project Agent', handle: 'projectagent', binding: { type: 'local', localAgentId: backend } });
  const thread = await api('/chats', { kind: 'direct', memberIds: [contact.id] });
  const wait = runId => new Promise((resolve, reject) => {
    const check = () => {
      const run = app.store.get('thread', thread.id)?.runs.find(item => item.id === runId);
      if (!run || ['queued', 'running', 'verifying'].includes(run.status)) return;
      clearTimeout(timer); changes.off('change', check); resolve(run);
    };
    const timer = setTimeout(() => { changes.off('change', check); reject(new Error('Run did not finish')); }, 6000);
    changes.on('change', check); check();
  });
  return { app, api, request, thread, contact, projects, executions, wait };
}

test('desktop private chat inherits the Agent directory and stages files outside it', async t => {
  const f = await fixture(t);
  const path = `/threads/${f.thread.id}`;
  assert.equal((await f.api(`${path}/working-directory`)).effectiveProject, null);
  const project = await f.app.registerExecutionProject(f.projects.first);
  await f.api(`/contacts/${f.contact.id}/working-directory`, { selection: project.id });
  const staleManaged = await f.request(`${path}/messages`, { text: 'Use the old managed default', workingProjectId: null });
  assert.equal(staleManaged.status, 409);
  assert.equal(staleManaged.body.error.code, 'working_directory_changed');
  const choice = await f.api(`${path}/working-directory`);
  assert.equal(choice.selection, 'inherit');
  assert.equal(choice.effectiveProject.id, project.id);
  const uploaded = await f.api(`${path}/attachments`, { clientId: undefined, name: 'diagram.png', mime: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+YPioAAAAASUVORK5CYII=' });
  const clientId = 'working-project-next-message';
  const result = await f.api(`${path}/messages`, { text: 'Read this project', workingProjectId: project.id, clientId,
    attachments: [{ mediaId: uploaded.media.id }] });
  assert.ok((await f.api(path)).localTextSendClientIds.includes(clientId));
  const run = await f.wait(result.runs.at(-1).id);
  assert.equal(run.status, 'completed', run.error);
  assert.equal(f.executions[0].childDirectory, f.projects.first);
  assert.ok(f.executions[0].mediaFiles[0].path.startsWith(join(f.app.store.dataDir, 'workspaces') + sep));
  assert.deepEqual(await readdir(f.projects.first), []);
});

test('a changed selection rejects stale sends, and a replaced directory is never executed', async t => {
  const f = await fixture(t);
  const path = `/threads/${f.thread.id}`;
  const first = await f.app.registerExecutionProject(f.projects.first);
  const second = await f.app.registerExecutionProject(f.projects.second);
  await f.api(`${path}/working-directory`, { selection: first.id });
  await f.api(`${path}/working-directory`, { selection: second.id });
  const stale = await f.request(`${path}/messages`, { text: 'Use the previous selection', workingProjectId: first.id });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'working_directory_changed');
  await rename(f.projects.second, `${f.projects.second}-original`);
  await mkdir(f.projects.second);
  const changed = await f.request(`${path}/messages`, { text: 'Use the selected directory', workingProjectId: second.id });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error.code, 'working_directory_unavailable');
  assert.equal((await f.api(path)).runs.length, 0);
  assert.deepEqual(f.executions, []);
});

test('a read-only project and a group cannot acquire execution-directory access', async t => {
  const f = await fixture(t);
  const readOnly = await f.api('/roomie/projects', { path: f.projects.first });
  const path = `/threads/${f.thread.id}/working-directory`;
  assert.equal((await f.request(path, { selection: readOnly.id })).status, 409);
  const other = await f.api('/contacts', { kind: 'agent', name: 'Another Agent', handle: 'anotheragent', binding: { type: 'local', localAgentId: 'codex' } });
  const group = await f.api('/chats', { kind: 'group', title: 'Project group', memberIds: [f.contact.id, other.id] });
  assert.equal((await f.request(`/threads/${group.id}/working-directory`)).status, 409);
});

test('oversized text materials are rejected before adding a remote chat message', async t => {
  const f = await fixture(t);
  const connection = f.app.store.put('connection', { id: 'fixture_a2a', type: 'a2a', name: 'Fixture endpoint', url: 'http://127.0.0.1:9' });
  const peer = await f.api('/contacts', { kind: 'agent', name: 'Remote Agent', handle: 'remoteagent', binding: { type: 'connection', connectionId: connection.id } });
  const chat = await f.api('/chats', { kind: 'direct', memberIds: [peer.id] });
  const response = await f.request(`/threads/${chat.id}/messages`, { text: 'Analyze this file',
    attachments: [{ name: 'sample.swift', text: '目录'.repeat(1500) }] });
  assert.equal(response.status, 413);
  assert.equal(response.body.error.code, 'remote_project_material_limit');
  assert.equal(f.app.store.require('thread', chat.id).messages.length, 0);
});

test('Claude can read selected project files through its existing scoped tool broker', async t => {
  const f = await fixture(t, 'claude');
  const path = `/threads/${f.thread.id}`;
  await writeFile(join(f.projects.first, 'README.md'), 'Public synthetic project contents');
  const project = await f.app.registerExecutionProject(f.projects.first);
  await f.api(`${path}/working-directory`, { selection: project.id });
  const result = await f.api(`${path}/messages`, { text: 'Read the project', workingProjectId: project.id });
  const run = await f.wait(result.runs.at(-1).id);
  assert.equal(run.status, 'completed', run.error);
  assert.ok(f.executions[0].toolSession.toolNames.includes('project_read'));
  assert.match(JSON.stringify(f.executions[0].projectRead), /Public synthetic project contents/);
});

test('Pi cannot launch a selected project with a pending legacy directory migration', async t => {
  const f = await fixture(t, 'pi');
  const path = `/threads/${f.thread.id}`;
  await mkdir(join(f.projects.second, 'commands'));
  // Windows only allows unprivileged directory links as junctions; both report as symbolic links to lstat.
  await symlink(f.projects.second, join(f.projects.first, '.pi'), process.platform === 'win32' ? 'junction' : 'dir');
  const project = await f.app.registerExecutionProject(f.projects.first);
  await f.api(`${path}/working-directory`, { selection: project.id });
  const result = await f.api(`${path}/messages`, { text: 'Read the selected directory', workingProjectId: project.id });
  const run = await f.wait(result.runs.at(-1).id);
  assert.equal(run.status, 'blocked', run.error);
  assert.match(run.error, /Pi.*迁移/);
  assert.deepEqual(f.executions, []);
  assert.deepEqual(await readdir(f.projects.second), ['commands']);
});

test('directory registry preserves aliases, moves only preferences and rejects stale edits', async t => {
  const f = await fixture(t);
  const registry = '/working-directories';
  const path = `/threads/${f.thread.id}/working-directory`;
  const contact = `/contacts/${f.contact.id}/working-directory`;
  const first = await f.app.registerExecutionProject(f.projects.first);
  const entry = async id => (await f.api(registry)).projects.find(item => item.id === id);
  const command = (item, action) => ({ projectId: item.id, revision: item.revision, action });
  const original = await entry(first.id);
  assert.equal(original.available, true);
  assert.equal((await f.request(registry, { ...command(original, 'rename'), name: 'X', root: f.projects.second })).status, 400);
  assert.equal((await f.request(registry, command(original, 'enable'))).status, 409);
  await f.api(registry, { ...command(original, 'rename'), name: 'Inbox' });
  assert.equal((await f.app.registerExecutionProject(f.projects.first)).name, 'Inbox');
  const renamed = await entry(first.id);
  await f.api(contact, { selection: first.id });
  assert.equal((await f.api(path)).defaultProject.name, 'Inbox');
  assert.equal((await f.request(registry, command(renamed, 'forget'))).status, 409);
  await f.api(path, { selection: first.id });
  const second = await f.app.registerExecutionProject(f.projects.second);
  await rename(f.projects.first, f.projects.first + '-moved');
  const obsolete = { id: 'contacts:retired', selection: first.id, binding: 'removed' };
  f.app.store.put('agent_execution_preference', obsolete);
  const missing = await entry(first.id);
  assert.equal(missing.available, false);
  assert.equal(missing.uses.length, 2);
  await f.api(registry, { ...command(missing, 'replace'), replacementId: second.id });
  assert.equal((await f.api(path)).effectiveProject.id, second.id);
  assert.equal((await f.api(contact)).selection, second.id);
  assert.ok(!f.app.store.get('agent_execution_preference', obsolete.id));
  assert.equal((await f.request(path, { selection: first.id })).status, 409);
  await f.api(registry, command(await entry(second.id), 'forget'));
  assert.equal((await f.api(path)).selection, 'inherit');
  assert.equal((await f.api(contact)).selection, null);
  assert.ok(f.app.store.get('project_resource', second.id));
  assert.deepEqual(await readdir(f.projects.second), []);
});

test('a folder lost after acceptance blocks dispatch, and recovery reuses the message exactly once', async t => {
  const f = await fixture(t);
  const path = `/threads/${f.thread.id}`;
  const worker = f.app.worker;
  const first = await f.app.registerExecutionProject(f.projects.first);
  const second = await f.app.registerExecutionProject(f.projects.second);
  await f.api(path + '/working-directory', { selection: first.id });
  const kick = worker.kick;
  worker.kick = () => {};
  const send = { text: 'Test', workingProjectId: first.id, clientId: 'test-accept-first' };
  const accepted = (await f.api(path + '/messages', send)).runs.at(-1);
  assert.equal(accepted.status, 'queued');
  await rename(f.projects.first, f.projects.first + '-old');
  await mkdir(f.projects.first);
  assert.equal((await f.api(path + '/messages', send)).runs.at(-1).id, accepted.id);
  worker.kick = kick;
  worker.kick();
  const blocked = await f.wait(accepted.id);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.directoryBlocked, 'changed');
  assert.equal(blocked.directoryDispatch, undefined);
  assert.equal(f.executions.length, 0);
  const next = await f.api(path + '/working-directory', { selection: second.id });
  assert.equal(next.retryRunId, blocked.id);
  const retry = { runId: blocked.id, retryWorkingProjectId: second.id, clientId: 'test-recover-second' };
  const attempt = (await f.api(path + '/retry', retry)).runs.at(-1);
  const completed = await f.wait(attempt.id);
  assert.equal(completed.status, 'completed', completed.error);
  assert.equal(completed.messageId, blocked.messageId);
  assert.equal(completed.directoryRetryOf, blocked.id);
  assert.equal(completed.directoryDispatch.revision, 1);
  assert.equal(completed.directoryDispatch.name, 'second');
  await f.api(path + '/retry', retry);
  assert.equal((await f.request(path + '/retry', { ...retry, clientId: 'test-recover-again' })).status, 409);
  assert.equal(f.executions.length, 1);
  assert.equal(f.executions[0].workspace, f.projects.second);
  assert.equal((await f.api(path)).runs[0].workingProject.projectId, first.id);
});

test('legacy identities require host confirmation, and one managed turn keeps the preference', async t => {
  const f = await fixture(t);
  const path = `/threads/${f.thread.id}`;
  const first = await f.app.registerExecutionProject(f.projects.first);
  await f.api(path + '/working-directory', { selection: first.id });
  f.app.store.delete('execution_location', first.id);
  const choice = (await f.api(path + '/working-directory')).effectiveProject;
  assert.equal(choice.reason, 'legacy');
  assert.equal(choice.available, false);
  const body = { text: 'One turn', workingProjectId: first.id };
  assert.equal((await f.request(path + '/messages', body)).status, 409);
  const run = await f.wait((await f.api(path + '/messages', { ...body, managedOnce: true })).runs.at(-1).id);
  assert.equal(run.status, 'completed', run.error);
  assert.equal(run.managedOnce, true);
  assert.equal(run.workingProject, undefined);
  assert.equal(run.projectSnapshot, undefined);
  assert.ok(f.executions[0].workspace.startsWith(join(f.app.store.dataDir, 'workspaces') + sep));
  assert.equal((await f.api(path + '/working-directory')).selection, first.id);
  const replacement = await f.app.registerExecutionProject(f.projects.first);
  assert.notEqual(replacement.id, first.id);
  assert.equal(f.app.store.get('agent_execution_project', replacement.id).grant, undefined);
});

test('restart requeues only an undispatched selection and preserves uncertain results', async t => {
  const root = await mkdtemp(join(tmpdir(), 'directory-crash-'));
  let store = new PersonalStore(root);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const run = { status: 'running', deliveryState: 'not_sent', mode: 'codex', workingProject: { locationRevision: 1 } };
  store.put('thread', { id: 'test', decisions: [], messages: [], events: [], runs: [
    { ...run, id: 'before' }, { ...run, id: 'after', directoryDispatch: { revision: 1 } },
    { ...run, id: 'legacy', workingProject: {} }, { ...run, id: 'cancelled', cancelPending: true },
  ] });
  store.close();
  store = new PersonalStore(root);
  store.recover();
  store.recover();
  assert.deepEqual(store.get('thread', 'test').runs.map(r => r.status), ['queued', 'unknown', 'unknown', 'unknown']);
});

test('macOS resolves a renamed APFS directory, never the replacement at the old path', { skip: process.platform !== 'darwin' }, async t => {
  const bin = await mkdtemp(join(tmpdir(), 'directory-host-'));
  t.after(() => rm(bin, { recursive: true, force: true }));
  const helper = join(bin, 'helper');
  const source = fileURLToPath(new URL('../../desktop/src/native/working-directory.c', import.meta.url));
  const build = spawnSync('/usr/bin/xcrun', ['clang', '-Wall', '-Werror', source, '-o', helper]);
  assert.equal(build.status, 0, build.stderr.toString());
  const f = await fixture(t, 'codex', { executionDirectoryHelper: helper });
  const path = `/threads/${f.thread.id}`;
  const first = await f.app.registerExecutionProject(f.projects.first);
  const saved = f.app.store.require('execution_location', first.id).identity;
  if (saved.kind !== 'apfs') return t.skip('temporary directory is not on APFS');
  await f.api(path + '/working-directory', { selection: first.id });
  const moved = f.projects.first + '-renamed';
  await rename(f.projects.first, moved);
  await mkdir(f.projects.first);
  const selected = (await f.api(path + '/working-directory')).effectiveProject;
  assert.equal(selected.root, moved);
  assert.equal(selected.locationRevision, 2);
  assert.equal((await f.app.registerExecutionProject(moved)).id, first.id);
  const launch = root => spawnSync(helper, ['launch', root, saved.volume, saved.inode, '/bin/pwd'], { encoding: 'utf8' });
  assert.equal(launch(f.projects.first).status, 12);
  assert.equal(launch(moved).stdout.trim(), moved);
  const result = await f.api(path + '/messages', { text: 'Test', workingProjectId: first.id });
  const run = await f.wait(result.runs.at(-1).id);
  assert.equal(run.directoryDispatch.revision, 2);
  assert.equal(f.executions[0].workspace, moved);
  await rm(moved, { recursive: true });
  assert.equal((await f.api(path + '/working-directory')).effectiveProject.available, false);
});

test('a possible writer waits for overlapping roots but unrelated folders and readers can run', async t => {
  const f = await fixture(t);
  const sub = join(f.projects.first, 'sub');
  await mkdir(sub);
  const [parent, child, other] = await Promise.all([f.projects.first, sub, f.projects.second].map(async path =>
    ({ projectId: (await f.app.registerExecutionProject(path)).id })));
  const worker = f.app.worker;
  const job = { project: child, writer: true, runId: 'active' };
  worker.active.set(job.runId, job);
  try {
    assert.equal(worker.directoryBusy({ workingProject: parent }), true);
    assert.equal(worker.directoryBusy({ workingProject: other }), false);
    job.writer = false;
    assert.equal(worker.directoryBusy({ workingProject: parent }), false);
    assert.equal(worker.directoryBusy({ workingProject: child, executionSnapshot: { runtime: { protocol: 'acp' } } }), true);
  } finally { worker.active.delete(job.runId); }
});

test('reselection can redirect a legacy pre-launch failure, never an uncertain or remote delivery', async t => {
  const f = await fixture(t);
  const path = `/threads/${f.thread.id}`;
  const first = await f.app.registerExecutionProject(f.projects.first);
  await f.api(path + '/working-directory', { selection: first.id });
  const worker = f.app.worker, kick = worker.kick;
  worker.kick = () => {};
  const accepted = (await f.api(path + '/messages', { text: 'fixture', workingProjectId: first.id })).runs.at(-1);
  const store = f.app.store;
  const edit = change => store.updateThread(f.thread.id, thread => change(thread.runs.at(-1)));
  edit(run => {
    run.status = 'blocked';
    run.error = '工作目录已移动、替换或暂时不可访问，请重新选择';
    delete run.workingProject.locationRevision;
    run.workingProject.remoteKey = 'remote';
  });
  store.delete('execution_location', first.id);
  const replacement = await f.app.registerExecutionProject(f.projects.first);
  const retry = { runId: accepted.id, retryWorkingProjectId: replacement.id };
  const remote = await f.api(path + '/working-directory', { selection: replacement.id });
  assert.deepEqual(remote.directoryFailureIds, []);
  assert.equal(remote.retryRunId, undefined);
  assert.equal((await f.request(path + '/retry', retry)).status, 409);
  edit(run => { delete run.workingProject.remoteKey; run.deliveryState = 'unknown'; });
  const uncertain = await f.api(path + '/working-directory');
  assert.deepEqual(uncertain.directoryFailureIds, []);
  assert.equal(uncertain.retryRunId, undefined);
  assert.equal((await f.request(path + '/retry', retry)).status, 409);
  edit(run => { run.deliveryState = 'not_sent'; });
  const ready = await f.api(path + '/working-directory');
  assert.deepEqual(ready.directoryFailureIds, [accepted.id]);
  assert.equal(ready.retryRunId, accepted.id);
  worker.kick = kick;
  const result = await f.api(path + '/retry', retry);
  assert.equal((await f.wait(result.runs.at(-1).id)).status, 'completed');
  const history = await f.api(path + '/working-directory');
  assert.deepEqual(history.directoryFailureIds, [accepted.id]);
  assert.equal(history.retryRunId, undefined);
  assert.equal((await f.request(path + '/retry', retry)).status, 409);
  const stale = await f.request(path + '/retry', { runId: accepted.id });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'directory_conflict');
  assert.equal(store.require('thread', f.thread.id).runs.length, 2);
  assert.equal(f.executions.length, 1);
});

test('after restart a dispatched ACP holds overlapping directories until its unsent process exits', async t => {
  const f = await fixture(t);
  const { store, worker } = f.app;
  const child = join(f.projects.first, 'nested');
  await mkdir(child);
  const project = await f.app.registerExecutionProject(f.projects.first);
  const other = await f.app.registerExecutionProject(child);
  const sessionId = 'interrupted-session';
  store.put('conversation_session', { id: sessionId, adapter: { id: 'acp' }, directory: f.projects.second, state: 'ready' });
  store.put('conversation_input', { id: 'writer', threadId: f.thread.id, state: 'prepared', sessionId });
  store.updateThread(f.thread.id, thread => {
    thread.runs.push({ id: 'writer', mode: 'codex', status: 'running', contactId: f.contact.id,
      deliveryState: 'not_sent', executionSnapshot: { runtime: { protocol: 'acp' } },
      workingProject: { projectId: project.id, locationRevision: 1 }, directoryDispatch: { revision: 1 } },
    { id: 'later', mode: 'codex', status: 'queued' });
  });
  store.recover();
  const second = { id: 'other', mode: 'codex', status: 'queued', localAgentId: 'pi', contactId: 'other-agent',
    workingProject: { projectId: other.id } };
  const allowed = () => worker.canStart({ id: 'different-chat' }, second, store.list('thread'));
  const current = () => store.require('thread', f.thread.id);
  assert.equal(allowed(), false);
  const receipt = join(f.projects.second, 'acpx-processes');
  await writeFile(receipt, process.pid + '\n');
  await worker.reconcileDirectoryProcesses();
  assert.equal(allowed(), false);
  assert.equal(store.nextQueuedRun(current()), null);
  await rm(receipt);
  await worker.reconcileDirectoryProcesses();
  assert.equal(allowed(), true);
  assert.equal(current().runs[0].status, 'blocked');
  assert.equal(current().runs[0].directoryDispatch.revision, 1);
  assert.equal(store.require('conversation_input', 'writer').state, 'not_sent');
  assert.equal(store.nextQueuedRun(current()).id, 'later');
  assert.equal(f.executions.length, 0);
});

test('a concurrent receipt supersedes a failed preflight and stale session registrations are not published', async t => {
  const f = await fixture(t);
  const { store, executionProjects } = f.app;
  const project = await f.app.registerExecutionProject(f.projects.first);
  const path = `/threads/${f.thread.id}`;
  await f.api(path + '/working-directory', { selection: project.id });
  const route = 'threads:' + f.thread.id + ':messages';
  const body = { clientId: 'concurrent-replay', text: 'fixture', workingProjectId: project.id };
  const before = executionProjects.resolve;
  executionProjects.resolve = async () => {
    store.idempotent(route, body.clientId, body, () => ({ applied: true }));
    throw new Error('disk gone');
  };
  await executionProjects.preflight(store.require('thread', f.thread.id), project.id, route, body);
  executionProjects.resolve = before;
  executionProjects.ownerScope = () => 'my-host';
  const record = store.require('agent_execution_project', project.id);
  store.put('agent_execution_project', { ...record, grant: { scope: 'my-host', nonce: 'fixture' } });
  assert.equal(executionProjects.sharedDirectories().length, 1);
  store.put('execution_location', { id: project.id, identity: { kind: 'session', session: 'previous-utility' } });
  assert.equal(executionProjects.sharedDirectories().length, 0);
});

test('a confirmed CLI exit releases the chat without retrying an unverified effect', async t => {
  const f = await fixture(t);
  const { store, worker } = f.app;
  const project = await f.app.registerExecutionProject(f.projects.first);
  const child = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
  assert.equal(child.status, 0);
  store.updateThread(f.thread.id, thread => {
    thread.runs.push({ id: 'uncertain', mode: 'codex', status: 'running', contactId: f.contact.id,
      deliveryState: 'not_sent', workingProject: { projectId: project.id, locationRevision: 1 },
      directoryDispatch: { revision: 1, pid: child.pid } }, { id: 'next', mode: 'codex', status: 'queued' });
  });
  store.recover();
  await worker.reconcileDirectoryProcesses();
  const current = store.require('thread', f.thread.id);
  assert.equal(current.runs[0].executionUnverified, true);
  assert.equal(store.nextQueuedRun(current).id, 'next');
  const result = await f.request(`/threads/${f.thread.id}/retry`, { runId: 'uncertain' });
  assert.equal(result.body.error.code, 'unknown_execution');
});
