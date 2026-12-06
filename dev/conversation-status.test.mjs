import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryPresentation, agentActivityPresentation, localWorkspaceRunActivity } from '../apps/personal/src/conversation-status.ts';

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
