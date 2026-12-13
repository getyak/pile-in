import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setActiveLocale } from '../apps/personal/src/i18n.ts';
import { deliveryPresentation, agentActivityPresentation, localWorkspaceRunActivity } from '../apps/personal/src/conversation-status.ts';

// The copy follows the active language, so every case states which language it asserts.
beforeEach(() => setActiveLocale('zh-Hans'));

test('sending, relay acceptance, and source acknowledgement have distinct copy', () => {
  assert.deepEqual(deliveryPresentation({ state: 'local' }, 'MacBook'), {
    label: '已保存在此设备', detail: '联网后自动发送',
  });
  assert.deepEqual(deliveryPresentation({ state: 'queued', sourceOnline: false }, 'MacBook'), {
    label: '已排队', detail: '等待 MacBook 上线',
  });
  assert.deepEqual(deliveryPresentation({ state: 'delivered' }, 'MacBook'), {
    label: '已送达', detail: '已保存到 MacBook 的原会话',
  });
});

test('login belongs to the agent, and explains how the original request resumes', () => {
  assert.deepEqual(agentActivityPresentation('waiting-login', 'Claude Code', 'MacBook'), {
    label: '等待登录', detail: '在 MacBook 登录 Claude Code 后自动继续。',
  });
  assert.deepEqual(agentActivityPresentation('waiting-login', 'Claude Code'), {
    label: '等待登录', detail: '在此 Mac 登录 Claude Code 后自动继续。',
  });
  assert.equal(agentActivityPresentation('running', 'Claude Code').label, '正在回复');
  assert.equal(agentActivityPresentation('failed', 'Claude Code').label, '回复失败');
  assert.equal(agentActivityPresentation('needs-check', 'Claude Code', 'MacBook').label, '结果待核对');
});

test('source-side execution failure preserves the committed delivery and uncertainty stays separate', () => {
  assert.equal(localWorkspaceRunActivity({ status: 'failed', deliveryState: 'not_sent' }), 'failed');
  assert.equal(localWorkspaceRunActivity({ status: 'failed', deliveryState: 'sending' }), 'needs-check');
  assert.equal(localWorkspaceRunActivity({ status: 'cancelled', cancelPending: true }), 'stopping');
  assert.equal(localWorkspaceRunActivity({ status: 'cancelled', stopUnconfirmed: true }), 'needs-check');
  assert.equal(localWorkspaceRunActivity({ status: 'completed' }), undefined);
});

test('the copy follows the active language', () => {
  setActiveLocale('en');
  assert.deepEqual(deliveryPresentation({ state: 'local' }, 'MacBook'), {
    label: 'Saved on this device', detail: 'Sends automatically once online',
  });
  assert.equal(agentActivityPresentation('running', 'Claude Code').label, 'Replying');
  assert.equal(agentActivityPresentation('waiting-login', 'Claude Code', 'MacBook').detail,
    'Sign in to Claude Code on MacBook and it continues automatically.');
  setActiveLocale('ja');
  assert.equal(deliveryPresentation({ state: 'delivered' }, 'MacBook').label, '配信済み');
  assert.equal(agentActivityPresentation('needs-check', 'Claude Code', 'MacBook').label, '結果の照合が必要');
  setActiveLocale('zh-Hant');
  assert.equal(deliveryPresentation({ state: 'queued', sourceOnline: false }, 'MacBook').detail, '等待 MacBook 上線');
});
