import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PersonalStore } from './store.mjs';
import { WorkspaceGuide } from './workspace-guide.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'guide-brand-'));
  const store = new PersonalStore(directory);
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const messenger = {
    createChat({ memberIds }) {
      const member = store.require('contact', memberIds[0]);
      return store.put('thread', { id: 'guide-chat', kind: 'direct', memberIds: ['self', member.id], title: member.name, messages: [] });
    }
  };
  return { store, guide: new WorkspaceGuide(store, messenger) };
}

test('the first-run guide introduces itself as Pile In Bot', async t => {
  const { store, guide } = await fixture(t);
  const { contactId, threadId } = guide.sync({ agents: [] });
  assert.equal(store.require('contact', contactId).name, 'Pile In Bot');
  assert.equal(store.require('contact', contactId).handle, 'pile-in-bot');
  assert.match(store.require('thread', threadId).messages[0].text, /我是Pile In Bot/);
});

test('branding upgrades a built-in guide without resetting the conversation or custom contacts', async t => {
  const { store, guide } = await fixture(t);
  const original = { id: 'agentroom_guide', systemRole: 'guide', kind: 'agent', name: '阿屋 Roo', handle: 'roo', binding: null, version: 1,
    availabilityReason: '先连接一位本机助手，阿屋 Roo就能和你聊天。' };
  store.put('contact', original);
  store.put('contact', { ...original, id: 'my-agent', systemRole: undefined, handle: 'mine' });
  store.put('contact', { ...original, id: 'agentroom_roomie', systemRole: 'roomie', name: 'Kit', handle: 'roomie' });
  store.put('setting', { id: 'workspace-guide', contactId: original.id, threadId: 'guide-chat' });
  const messages = [{ id: 'old-message', text: '嗨，我是阿屋 Roo。' }];
  store.put('thread', { id: 'guide-chat', kind: 'direct', memberIds: ['self', original.id], title: original.name, messages });
  guide.sync({ agents: [] });
  const upgraded = store.require('contact', original.id);
  assert.equal(upgraded.name, 'Pile In Bot');
  assert.equal(upgraded.handle, original.handle);
  assert.equal(upgraded.availabilityReason, '先连接一位本机助手，Pile In Bot就能和你聊天。');
  assert.equal(store.require('contact', 'agentroom_roomie').name, 'Pile In Bot');
  assert.equal(store.require('thread', 'guide-chat').title, 'Pile In Bot');
  assert.deepEqual(store.require('thread', 'guide-chat').messages, messages);
  assert.equal(store.require('contact', 'my-agent').name, original.name);
  guide.sync({ agents: [] });
  assert.deepEqual(store.require('contact', original.id), upgraded);
  store.put('contact', { ...upgraded, name: original.name, nameSource: 'custom' });
  guide.sync({ agents: [] });
  assert.equal(store.require('contact', original.id).name, original.name);
});
