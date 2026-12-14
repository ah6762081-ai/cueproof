import { lint } from './src/core.mjs';

const $ = id => document.getElementById(id);
const text = $('text');
const duration = $('duration');
const example = `1
00:00:00,500 --> 00:00:03,200
清晨，茶山还藏在雾里。

2
00:00:02,900 --> 00:00:05,500
竹篓里落下第一片新叶。

3
00:00:05,700 --> 00:00:06,100
听。

4
00:00:06,300 --> 00:00:09,500
水开了，满屋都是春天。`;

const copy = {
  privacy: ['仅在本机检查，不上传字幕', 'Checked locally. No uploads.'],
  heading: ['字幕检查', 'Subtitle check'],
  description: ['检查 SRT 和 WebVTT 的时间轴与格式。点击问题可定位到原文。',
    'Check SRT and WebVTT timing and formatting. Select an issue to jump to its line.'],
  demo: ['载入示例', 'Load demo'], open: ['打开文件', 'Open file'],
  source: ['字幕原文', 'Source'], save: ['保存副本', 'Save copy'], clear: ['清空', 'Clear'],
  drop: ['拖入字幕文件，或在此粘贴', 'Drop a file or paste subtitles here'],
  release: ['松开文件，开始检查', 'Drop to check subtitles'],
  duration: ['视频时长', 'Video length'], sec: ['秒', 's'], optional: ['可选', 'Optional'],
  run: ['检查字幕', 'Check'], results: ['检查结果', 'Results'], export: ['导出 JSON', 'Save JSON'],
  exportTitle: ['下载 JSON 报告，包含字幕原文', 'Download the JSON report, including cue text'],
  cues: ['字幕段', 'Cues'], errors: ['错误', 'Errors'], warnings: ['警告', 'Warnings'],
  error: ['错误', 'Error'], warning: ['警告', 'Warning'], more: ['显示更多问题', 'Show more issues'],
  idle: ['等待检查', 'Ready to check'],
  idleBody: ['载入示例，看看如何定位问题。', 'Load the demo to try jumping to an issue.'],
  dirty: ['待检查', 'Ready to check'],
  dirtyBody: ['点击“检查字幕”查看当前文本的结果。', 'Select Check to review the current text.'],
  clean: ['未发现问题', 'No issues found'],
  cleanBody: ['当前字幕已通过本次检查。', 'The current subtitles passed these checks.'],
  complete: ['检查完成', 'Check complete'], line: ['行', 'Line'], cue: ['段', 'Cue'],
  unknown: ['未知格式', 'Unknown'], reading: ['正在读取文件…', 'Reading file…'],
  invalid: ['请输入大于 0 的秒数，最多保留三位小数。', 'Enter a positive length in seconds with up to three decimals.'],
  readError: ['无法读取文件，请使用 UTF-8 编码的字幕。', 'Could not read this file. Use UTF-8 encoded subtitles.'],
  single: ['请一次只拖入一个字幕文件。', 'Drop one subtitle file at a time.'],
  failed: ['检查未完成，请核对字幕内容后重试。', 'Check failed. Review the source and try again.'],
  replace: ['替换当前字幕？未保存的修改将丢失。', 'Replace the current subtitles? Unsaved edits will be lost.']
};

let lang = 'zh';
let result = null;
let selected = -1;
let visible = 0;
let dirty = false;
let readToken = 0;
let status = '';
let starts = [0];
const tr = key => copy[key][lang === 'zh' ? 0 : 1];
const position = (key, n) => lang === 'zh' ? '第 ' + n + ' ' + tr(key) : tr(key) + ' ' + n;
const lineHeight = parseFloat(getComputedStyle(text).lineHeight);

function say(key) {
  status = key;
  const notice = $('notice');
  notice.classList.toggle('error', ['invalid', 'readError', 'single', 'failed'].includes(key));
  notice.textContent = key ? tr(key) : '';
  if (key === 'complete' && result) {
    const { cues, errors, warnings } = result.summary;
    notice.textContent += ' · ' + [
      [cues, 'cues'], [errors, 'errors'], [warnings, 'warnings']
    ].map(([count, label]) => {
      const name = tr(label);
      if (lang === 'zh') return count + ' ' + name;
      return count + ' ' + (count === 1 ? name.slice(0, -1) : name).toLowerCase();
    }).join(' · ');
  }
}

// Paint only visible line numbers. Never build one DOM node per subtitle line.
function gutter() {
  const first = Math.floor(text.scrollTop / lineHeight);
  const count = Math.ceil(text.clientHeight / lineHeight) + 1;
  const labels = [];
  for (let i = first; i < starts.length && i < first + count; i++) labels.push(i + 1);
  $('numbers').textContent = labels.join('\n');
  $('numbers').style.transform = 'translateY(' + (first * lineHeight - text.scrollTop) + 'px)';
}

function locate() {
  const cursor = text.selectionStart;
  let lo = 0, hi = starts.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (starts[mid] <= cursor) lo = mid + 1;
    else hi = mid;
  }
  $('location').textContent = text.value ? position('line', lo) + ' / ' + starts.length : '';
}

function syncSource() {
  const value = text.value;
  starts = [0];
  for (let i = value.indexOf('\n'); i !== -1; i = value.indexOf('\n', i + 1)) starts.push(i + 1);
  $('editor').classList.toggle('empty', !value);
  $('dropHint').hidden = Boolean(value);
  $('clear').disabled = !value && !$('filename').textContent;
  $('run').disabled = !value.trim();
  $('save').disabled = !value.trim();
  gutter();
  locate();
}

function jump(index) {
  const issue = result.issues[index];
  selected = index;
  $('issues').querySelector('[aria-current]')?.removeAttribute('aria-current');
  $('issues').querySelector('[data-index="' + index + '"]').setAttribute('aria-current', 'true');
  const i = Math.min(starts.length - 1, Math.max(0, issue.line - 1));
  text.focus({ preventScroll: true });
  text.setSelectionRange(starts[i], i + 1 < starts.length ? starts[i + 1] - 1 : text.value.length);
  text.scrollLeft = 0;
  text.scrollTop = Math.max(0, (i - 2) * lineHeight);
  text.scrollIntoView({ block: 'nearest' });
  locate();
  gutter();
}

function span(parent, className, value) {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = value;
  parent.append(node);
  return node;
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

function showIssues(count = 50) {
  const limit = Math.min(visible + count, result.issues.length);
  const fragment = document.createDocumentFragment();
  for (; visible < limit; visible++) {
    const issue = result.issues[visible];
    const li = document.createElement('li');
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'issue';
    row.dataset.index = visible;
    if (selected === visible) row.setAttribute('aria-current', 'true');
    const head = span(row, 'issue-head', '');
    const severity = span(head, 'severity ' + issue.severity, tr(issue.severity));
    severity.prepend(icon(issue.severity));
    span(head, '', position('line', issue.line));
    if (issue.cue != null) span(head, '', position('cue', issue.cue));
    head.append(icon('jump'));
    span(row, 'message', lang === 'zh' ? issue.messageZh : issue.message);
    const code = document.createElement('code');
    code.textContent = issue.code;
    row.append(code);
    li.append(row);
    fragment.append(li);
  }
  $('issues').append(fragment);
  $('more').hidden = visible === result.issues.length;
}

function render(preserve = false) {
  const offset = preserve ? $('report').scrollTop : 0;
  const count = preserve ? Math.max(50, visible) : 50;
  visible = 0;
  $('issues').replaceChildren();
  for (const id of ['cues', 'errors', 'warnings']) $(id).textContent = result?.summary[id] ?? '—';
  $('format').hidden = !result;
  $('format').textContent = result ? ({ srt: 'SRT', vtt: 'WebVTT' }[result.format] ?? tr('unknown')) : '';
  $('export').disabled = !result;
  const hasIssues = Boolean(result?.issues.length);
  $('blank').hidden = hasIssues;
  $('issues').hidden = !hasIssues;
  $('more').hidden = true;
  if (hasIssues) {
    showIssues(count);
  } else {
    const mode = result ? 'clean' : $('run').disabled ? 'idle' : 'dirty';
    $('blankTitle').textContent = tr(mode);
    $('blankBody').textContent = tr(mode + 'Body');
    $('done').toggleAttribute('hidden', !result);
    document.querySelector('.timeline').toggleAttribute('hidden', Boolean(result));
  }
  $('report').scrollTop = offset;
}

function invalidate() {
  result = null;
  selected = -1;
  say('');
  render();
}

function check() {
  if ($('run').disabled) return;
  const value = duration.value.trim();
  const durationMs = value ? Math.round(Number(value) * 1000) : undefined;
  if (value && (!/^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/.test(value) ||
      !Number.isSafeInteger(durationMs) || durationMs <= 0)) {
    invalidate();
    duration.setAttribute('aria-invalid', 'true');
    say('invalid');
    duration.focus();
    return;
  }
  duration.removeAttribute('aria-invalid');
  try {
    result = lint(text.value, { durationMs });
  } catch {
    invalidate();
    say('failed');
    return;
  }
  selected = -1;
  render();
  say('complete');
  if (matchMedia('(max-width: 850px)').matches) $('results').scrollIntoView({ block: 'start' });
}

function setSource(value, name) {
  readToken++;
  text.value = value;
  text.setSelectionRange(0, 0);
  text.scrollTop = text.scrollLeft = 0;
  $('filename').textContent = name;
  $('filename').title = name;
  dirty = false;
  syncSource();
  invalidate();
  if (value.trim()) check();
}

function mayReplace() {
  return !dirty || !text.value || window.confirm(tr('replace'));
}

async function loadFiles(files) {
  const token = ++readToken;
  if (files.length !== 1) return say('single');
  if (!mayReplace()) return;
  const file = files[0];
  say('reading');
  try {
    const data = await file.arrayBuffer();
    if (token !== readToken) return;
    const source = new TextDecoder('utf-8', { fatal: true }).decode(data);
    if (!source.trim() || source.includes('\0')) return say('readError');
    setSource(source, file.name);
  } catch {
    if (token === readToken) say('readError');
  }
}

function download(file, name) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.download = name;
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function saveReport() {
  if (!result) return;
  const file = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
  download(file, 'cueproof-report.json');
}

function saveCopy() {
  const value = text.value;
  if (!value.trim()) return;
  const ext = /^WEBVTT(?:\s|$)/.test(value.trimStart()) ? 'vtt' : 'srt';
  const base = $('filename').textContent.replace(/\.(srt|vtt|webvtt)$/i, '') || 'subtitles';
  const file = new Blob([value.endsWith('\n') ? value : value + '\n'], { type: 'text/plain;charset=utf-8' });
  download(file, base + '.edited.' + ext);
}

function switchLanguage(language) {
  lang = language;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = 'CueProof · ' + tr('heading');
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = tr(el.dataset.t);
  for (const el of document.querySelectorAll('[data-lang]')) {
    el.setAttribute('aria-pressed', String(el.dataset.lang === lang));
  }
  duration.placeholder = tr('optional');
  $('export').title = tr('exportTitle');
  say(status);
  locate();
  render(true);
}

for (const el of document.querySelectorAll('[data-lang]')) {
  el.addEventListener('click', () => switchLanguage(el.dataset.lang));
}
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', event => {
  const files = Array.from(event.target.files);
  event.target.value = '';
  if (files.length) loadFiles(files);
});
$('demo').addEventListener('click', () => {
  if (mayReplace()) setSource(example, 'mountain.srt');
});
$('clear').addEventListener('click', () => {
  if (mayReplace()) setSource('', '');
});
$('run').addEventListener('click', check);
$('export').addEventListener('click', saveReport);
$('save').addEventListener('click', saveCopy);
$('issues').addEventListener('click', event => {
  const row = event.target.closest('button[data-index]');
  if (row && result) jump(Number(row.dataset.index));
});
$('more').addEventListener('click', () => {
  const first = visible;
  showIssues();
  $('issues').children[first]?.querySelector('button').focus();
});
text.addEventListener('input', () => {
  readToken++;
  dirty = true;
  syncSource();
  invalidate();
});
text.addEventListener('scroll', gutter);
text.addEventListener('select', locate);
document.addEventListener('selectionchange', () => { if (document.activeElement === text) locate(); });
window.addEventListener('resize', gutter);
duration.addEventListener('input', () => {
  duration.removeAttribute('aria-invalid');
  invalidate();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
    event.preventDefault();
    check();
  }
});

for (const name of ['dragenter', 'dragover']) {
  document.addEventListener(name, event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    $('target').hidden = false;
  });
}
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) $('target').hidden = true;
});
document.addEventListener('drop', event => {
  $('target').hidden = true;
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  loadFiles(Array.from(event.dataTransfer.files));
});

$('key').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
syncSource();
switchLanguage('zh');
