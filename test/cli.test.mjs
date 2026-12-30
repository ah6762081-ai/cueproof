import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lint } from '../src/core.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function cli(args, input = '') {
  const run = spawnSync(process.execPath, ['bin/cueproof.mjs', ...args], {
    input, cwd: root, encoding: 'utf8'
  });
  assert.ifError(run.error);
  return run;
}

test('reports both files even when one fails', () => {
  const { status, stdout } = cli(['--json', 'examples/overlap.vtt', 'examples/tea.srt']);
  assert.equal(status, 1);
  const [bad, good] = JSON.parse(stdout);
  assert.deepEqual(bad.issues.map(i => i.code).sort(), ['OVERLAP', 'TOO_SHORT']);
  assert.deepEqual(good.summary, { cues: 2, errors: 0, warnings: 0 });
});

test('warning policy changes status and preserves the report', () => {
  const input = 'WEBVTT\n\n00:00.000 --> 00:00.699\n你好';
  const a = cli(['--json', '-'], input);
  const b = cli(['--json', '--strict', '-'], input);
  assert.equal(a.status, 0);
  assert.equal(b.status, 1);
  assert.equal(a.stdout, b.stdout);
  assert.deepEqual(JSON.parse(a.stdout), [{ file: '-', ...lint(input) }]);
});

test('duration accepts fractional seconds and warns in Chinese for overrun', () => {
  const a = cli(['--lang', 'zh', '--duration', '5.899', 'examples/tea.srt']);
  assert.equal(a.status, 1);
  assert.match(a.stdout, /PAST_END.*[\u4e00-\u9fff]/);
  assert.equal(cli(['--duration', '5.90', 'examples/tea.srt']).status, 0);
});

test('duration accepts decimal shorthand and rounds to the nearest millisecond', () => {
  const input = 'WEBVTT\n\n00:00.000 --> 00:00.750\n早安';
  for (const [value, durationMs, expected] of [
    ['.750', 750, 0], ['.749', 749, 1], ['1.', 1000, 0], ['0.7496', 750, 0],
  ]) {
    const run = cli(['--json', '--duration', value, '-'], input);
    assert.equal(run.status, expected, value);
    assert.deepEqual(JSON.parse(run.stdout), [{ file: '-', ...lint(input, { durationMs }) }]);
  }
});

test('duration rounds decimal half milliseconds up, including across a second', () => {
  for (const [value, end, expected] of [
    ['2.0034999', '02.004', 1],
    ['2.0035', '02.004', 0],
    ['2.0035001', '02.004', 0],
    ['1.9995', '02.000', 0],
  ]) {
    const input = 'WEBVTT\n\n00:00.000 --> 00:' + end + '\n早安';
    const run = cli(['--json', '--duration', value, '-'], input);
    assert.equal(run.status, expected, value);
    assert.deepEqual(JSON.parse(run.stdout)[0].issues.map(i => i.code), expected ? ['PAST_END'] : [], value);
  }
});

test('a duration just below a half-millisecond boundary cannot hide a late cue', () => {
  const input = '00:00:00,000 --> 00:00:01,004\nHi';
  const run = cli(['--json', '--duration', '1.003499999999999999', '-'], input);
  assert.equal(run.status, 1);
  assert.deepEqual(JSON.parse(run.stdout)[0].issues.map(i => i.code), ['PAST_END']);
});

test('integer limits reject fractional digits even when Number rounds them away', () => {
  const input = 'WEBVTT\n\n00:00.000 --> 00:01.000\nA\nB';
  for (const [flag, value] of [
    ['--lines', '2.0000000000000001'], ['--width', '41.9999999999999999'],
    ['--min-ms', '699.99999999999999'], ['--max-ms', '7000.0000000000001'],
  ]) {
    const run = cli(['--json', flag, value, '-'], input);
    assert.equal(run.status, 2, flag);
    assert.equal(run.stdout, '', flag);
    assert.ok(run.stderr.includes(flag), run.stderr);
  }
  const valid = cli(['--json', '--lines', '2.0', '--width', '0042.00', '--min-ms', '700.0',
    '--max-ms', '7000.000', '--max-cps', '2.5', '-'], input);
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(valid.stdout), [{ file: '-', ...lint(input) }]);
});

test('input failures do not leave a partial JSON document', () => {
  for (const args of [[], ['--width', '0', '-'], ['--duration', 'NaN', '-'],
    ['--duration', '.', '-'], ['--duration', '.000', '-'], ['--duration', '1..2', '-'],
    ['--duration', '0.0001', '-'], ['--max-cps', 'Infinity', '-'], ['--min-ms', '7300', '-'],
    ['--lines', '2.4', '-'], ['--lang', 'fr', '-'], ['-', '-'], ['examples/tea.srt', 'missing.vtt']]) {
    const run = cli(['--json', ...args]);
    assert.equal(run.status, 2, JSON.stringify(args));
    assert.equal(run.stdout, '');
    assert.ok(run.stderr.includes('cueproof'));
  }
});

test('invalid UTF-8 identifies the failed input without emitting a partial batch', t => {
  const dir = mkdtempSync(join(tmpdir(), 'cueproof-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'bad clip.srt');
  writeFileSync(file, Buffer.from([0xc3, 0x28]));

  const run = cli(['--json', 'examples/tea.srt', file]);
  assert.equal(run.status, 2);
  assert.equal(run.stdout, '');
  assert.ok(run.stderr.includes(JSON.stringify(file)), run.stderr);
  assert.match(run.stderr, /invalid UTF-8/i);

  const zh = cli(['--lang', 'zh', '--json', '-'], Buffer.from([0xff, 0xfe]));
  assert.equal(zh.status, 2);
  assert.equal(zh.stdout, '');
  assert.match(zh.stderr, /"-".*UTF-8.*[\u4e00-\u9fff]/);
});

test('NUL input fails the whole batch before any JSON is written', () => {
  const timing = '00:00:00,000 --> 00:00:01,000\n';
  for (const input of [Buffer.from(timing + 'A\0B'), Buffer.from(timing + 'Hello', 'utf16le')]) {
    const { status, stdout, stderr } = cli(['--json', '--strict', 'examples/tea.srt', '-'], input);
    assert.equal(status, 2);
    assert.equal(stdout, '');
    assert.match(stderr, /"-".*NUL.*UTF-8/);
  }
  const zh = cli(['--lang', 'zh', '-'], timing + '\0');
  assert.equal(zh.status, 2);
  assert.match(zh.stderr, /含有 NUL 字符/);
});

test('UTF-8 with a BOM and multilingual text remains valid', () => {
  const input = '\uFEFFWEBVTT\n\n00:00.000 --> 00:01.000\nHi 你好 👋';
  const { status, stdout } = cli(['--strict', '--json', '-'], Buffer.from(input));
  assert.equal(status, 0);
  assert.equal(JSON.parse(stdout)[0].cues[0].text, 'Hi 你好 👋');
});

test('a custom threshold accepts exact widths', () => {
  const srt = '1\n00:00:00,000 --> 00:00:01,000\n中文';
  assert.equal(cli(['--strict', '--width', '4', '-'], srt).status, 0);
  assert.equal(cli(['--strict', '--width', '3', '-'], srt).status, 1);
});
