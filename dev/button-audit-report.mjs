// The target only orders the review list. It never changes a score or decides what to click.
export function parseScoreTarget(value) {
  if (value === undefined) return 96;
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d?)$/.test(value)) {
    throw new Error('Expected --score-target=<integer from 0 to 99>');
  }
  return Number(value);
}

function summarize(controls, scoreTarget) {
  const scored = controls.filter(control => Number.isFinite(control.score));
  const sum = scored.reduce((total, item) => total + item.score, 0);
  return {
    scoreTarget,
    scoredControls: scored.length,
    feedbackScored: scored.filter(item => item.clicked && Number.isFinite(item.dims?.feedback)).length,
    averageScore: scored.length ? sum / scored.length : null,
    minimumScore: scored.length ? scored.reduce((min, item) => Math.min(min, item.score), Infinity) : null,
    atOrBelowTarget: scored.filter(item => item.score <= scoreTarget).length,
  };
}

const average = stats => {
  if (stats.averageScore == null) return '未计分';
  if (stats.averageScore < 100 && stats.averageScore > 99.99) return '>99.99';
  return stats.averageScore.toFixed(2);
};

const name = control => control.accessibleName || control.testid || '(无名称)';
const cell = value => String(value).replace(/[\r\n]+/g, ' ').replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const anchor = (state, control) => 'control-' + state.index + '-' + control.index;

export function createAuditReport(input, scoreTarget) {
  const { duplicates, issues } = input;
  const states = input.states.map(state => ({ ...state, scores: summarize(state.controls, scoreTarget) }));
  const summary = { ...input.summary, ...summarize(states.flatMap(state => state.controls), scoreTarget) };
  const review = states.flatMap(state => state.controls
    .filter(control => Number.isFinite(control.score) && control.score <= scoreTarget)
    .map(control => ({ state, control }))).sort((a, b) => a.control.score - b.control.score);

  const heading = '视口 ' + summary.viewport + ' · 界面 ' + summary.states + ' 个 · 控件观察 ' + summary.controls +
    ' 次 · 实际点击 ' + summary.clicked + ' 次 · 无反馈 ' + summary.deadClicks + ' 次';
  const evidence = '平均分 ' + average(summary) + ' · 最低分 ' + (summary.minimumScore ?? '未计分') +
    ' · 不超过 ' + scoreTarget + ' 分的观察 ' + summary.atOrBelowTarget + ' 次';
  const scope = '共计分 ' + summary.scoredControls + ' 次，其中 ' + summary.feedbackScored +
    ' 次包含点击反馈。同一控件在不同界面分别统计。未测量的维度不参与评分。';
  const markdown = ['# 按钮审计报告', '', '生成于 ' + new Date().toISOString(), '', heading, '', evidence, '', scope, '',
    '已是当前项的重复点击 ' + summary.expectedNoops + ' 次 · 滚动后仍不可见 ' + summary.offscreen +
    ' 个 · 聚焦后才显现 ' + summary.focusRevealed + ' 个', '',
    '| 界面 | 观察 | 点击 | 无反馈 | 平均分 | 最低分 | ≤ ' + scoreTarget + ' |', '|---|---|---|---|---|---|---|'];
  for (const { index, label, controls, scores } of states) {
    const clicks = controls.filter(control => control.clicked);
    const dead = clicks.filter(control => control.outcome === 'none' && !control.noopExpected);
    markdown.push('| ' + [index + ' ' + cell(label), controls.length, clicks.length, dead.length,
      average(scores), scores.minimumScore ?? '—', scores.atOrBelowTarget].join(' | ') + ' |');
  }
  if (review.length) {
    markdown.push('', '## 优先复查', '', '| 界面 | 控件 | 标识 | 分数 |', '|---|---|---|---|');
    for (const { state, control } of review) {
      markdown.push('| ' + [state.index + ' ' + cell(state.label), cell(name(control)),
        cell(control.testid || '—'), control.score].join(' | ') + ' |');
    }
  }
  if (duplicates.length) {
    markdown.push('', '## 同一界面再次到达（未重复审计）', '', '| 界面 | 与哪一页相同 |', '|---|---|');
    for (const duplicate of duplicates) markdown.push('| ' + duplicate.label + ' | ' + duplicate.duplicateOf + ' |');
  }
  markdown.push('', '## 问题清单（按严重度）', '', '| 级别 | 类型 | 界面 | 控件 | 详情 |', '|---|---|---|---|---|');
  for (const issue of [...issues].sort((a, b) => b.severity - a.severity)) markdown.push('| ' + issue.severity + ' | ' + issue.kind + ' | ' + issue.state + ' | ' + issue.name + ' | ' + issue.detail + ' |');
  if (summary.pageErrors.length) markdown.push('', '## 页面异常', '', ...summary.pageErrors.map(error => '- ' + error));


  const escapeHtml = value => String(value ?? '').replace(/[&<>"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[character]));
  const html = ['<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>按钮审计</title>', '<style>tr:target{background:#fff2ba}body{font:14px/1.5 -apple-system,"PingFang SC",sans-serif;margin:24px;color:#1c1c1e}img{max-width:100%;border:1px solid #d9d9de;border-radius:6px}table{border-collapse:collapse;width:100%;margin:8px 0 32px}td,th{border-bottom:1px solid #ececef;padding:6px 8px;vertical-align:top;text-align:left}th{background:#f7f7f9}.crop{max-height:56px;border:none}.bad{color:#c62f2f}.tag{display:inline-block;background:#eef;padding:0 6px;border-radius:4px;margin-right:4px}</style>'];
  html.push('<h1>按钮审计报告</h1><p>' + heading + '</p><p><b>' + evidence + '</b></p><p>' + scope + '</p>');
  if (review.length) {
    html.push('<h2>优先复查</h2><ol>');
    for (const { state, control } of review) {
      html.push('<li><a href="#' + anchor(state, control) + '">' + control.score + ' 分 · ' +
        escapeHtml(state.label) + ' · ' + escapeHtml(name(control)) + '</a></li>');
    }
    html.push('</ol>');
  }
  for (const state of states) {
    html.push('<h2>' + state.index + ' · ' + escapeHtml(state.label) + ' · 平均分 ' + average(state.scores) + '</h2>');
    html.push('<img src="' + escapeHtml(state.file) + '" alt="' + escapeHtml(state.label) + '">');
    html.push('<table><tr><th>#</th><th>截图</th><th>名称</th><th>类型</th><th>尺寸</th><th>命中</th><th>键盘</th><th>反馈</th><th>分数</th></tr>');
    for (const control of state.controls) {
      const feedback = control.clicked ? (control.outcome === 'none' ? (control.noopExpected ? '已是当前项' : '<span class="bad">无变化</span>') : escapeHtml(control.outcome) + (control.latency === null ? '' : ' · 首次 DOM 变化 ' + control.latency + 'ms') + (control.preClick > 100 ? ' <small>（点击前等待 ' + control.preClick + 'ms）</small>' : '')) : '<span class="tag">' + escapeHtml(control.risk) + '</span>';
      html.push('<tr id="' + anchor(state, control) + '"><td>' + control.index + '</td><td>' + (control.crop ? '<img class="crop" src="' + escapeHtml(control.crop) + '">' : '') + '</td><td>' + escapeHtml(control.accessibleName || control.testid || '(无名称)') + '<br><small>' + escapeHtml(control.testid) + '</small></td><td>' + escapeHtml(control.kind) + '</td><td>' + Math.round(control.rect.width) + '×' + Math.round(control.rect.height) + '</td><td>' + escapeHtml(control.hit) + '</td><td>' + (control.disabled && !control.focusable ? '已禁用' : control.focusable ? (control.focusRing === false ? '<span class="bad">可聚焦·无焦点环</span>' : control.focusRing ? '可聚焦·有焦点环' : '可聚焦·未测量') : '<span class="bad">不可聚焦</span>') + '</td><td>' + feedback + '</td><td>' + (control.score ?? '') + '</td></tr>');
    }
    html.push('</table>');
  }
  return { report: { summary, states, duplicates, issues }, markdown: markdown.join('\n'), html: html.join('\n') };
}
