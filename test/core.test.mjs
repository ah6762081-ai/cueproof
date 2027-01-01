import test from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../src/core.mjs';

const errors = new Set([
  'NO_CUES', 'BAD_TIMING', 'EMPTY_TEXT', 'INVALID_RANGE',
  'OVERLAP', 'OUT_OF_ORDER', 'PAST_END',
]);
const warnings = new Set([
  'TOO_SHORT', 'TOO_LONG', 'READING_SPEED', 'LINE_WIDTH', 'LINE_COUNT',
]);

// All call sites exercise the public text interface.
function check(text, options) {
  const result = lint(text, options);
  const { issues, summary, cues } = result;
  for (const issue of issues) {
    const { code, severity, line, cue, message, messageZh } = issue;
    assert.ok(errors.has(code) || warnings.has(code), 'Unexpected issue code ' + code);
    assert.equal(severity, errors.has(code) ? 'error' : 'warning', code);
    assert.ok(Number.isInteger(line) && line > 0, 'Line numbers must start at 1');
    assert.ok(cue === null || (Number.isInteger(cue) && cue > 0), 'Invalid cue number');
    assert.match(message, /[a-zA-Z]/, 'Missing English text for ' + code);
    assert.match(messageZh, /\p{Script=Han}/u, 'Missing Chinese text for ' + code);
  }
  assert.deepEqual(summary, {
    cues: cues.length,
    errors: issues.filter(issue => issue.severity === 'error').length,
    warnings: issues.filter(issue => issue.severity === 'warning').length,
  });
  return result;
}

function one(text, end = '00:00:01,000') {
  return ['1', '00:00:00,000 --> ' + end, text, ''].join('\n');
}

function codes(result) {
  return result.issues.map(issue => issue.code).sort();
}

function clean(text, options) {
  const result = check(text, options);
  assert.deepEqual(result.issues, []);
  return result;
}

test('SRT with BOM and CRLF keeps physical line numbers and multiline cue text', () => {
  const srt = [
    '\uFEFF1', '00:00:00,050 --> 00:00:01,980', 'Hello,', '达州', '',
    '2', '01:02:03,004 --> 01:02:06,007', 'Second cue', '',
  ].join('\r\n');
  const { format, cues } = clean(srt);
  assert.equal(format, 'srt');
  assert.deepEqual(cues.map(({ index, line, startMs, endMs, text }) =>
    [index, line, startMs, endMs, text]), [
    [1, 2, 50, 1980, 'Hello,\n达州'],
    [2, 7, 3723004, 3726007, 'Second cue'],
  ]);
});

test('SRT numbering comes from input order, not external cue IDs', () => {
  const srt = '42\n00:00:01,000 --> 00:00:03,000\nLast line, no trailing newline';
  const { cues } = clean(srt);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].index, 1);
  assert.equal(cues[0].text, 'Last line, no trailing newline');
});

test('WebVTT supports a descriptive header, cue identifier, short timestamps and settings', () => {
  const vtt = [
    '\uFEFFWEBVTT - Film captions', '', 'opening-scene',
    '00:01.250 --> 00:03.500 line:80% position:40% align:start',
    'A morning in Sichuan', '',
  ].join('\r\n');
  const { format, cues } = clean(vtt);
  assert.equal(format, 'vtt');
  assert.equal(cues.length, 1);
  assert.equal(cues[0].line, 4);
  assert.equal(cues[0].startMs, 1250);
  assert.equal(cues[0].endMs, 3500);
  assert.equal(cues[0].text, 'A morning in Sichuan');
});

test('WebVTT identifiers can resemble timestamps or block headers before valid timings', () => {
  for (const id of ['00:00:01.250', '00:00:01.250 - intro', '00:01.250 → 清晨',
    'NOTE', 'NOTE scene 1', 'STYLE', 'REGION']) {
    const { cues } = clean([
      'WEBVTT', '', id, '00:01.250 --> 00:03.500 align:start', '清晨',
    ].join('\n'));
    assert.deepEqual(cues, [{ index: 1, line: 4, startMs: 1250, endMs: 3500, text: '清晨' }], id);
  }
});

test('a malformed WebVTT timing containing --> cannot become an identifier', () => {
  const result = check([
    'WEBVTT', '', '00:00.000 --> broken', '00:01.000 --> 00:02.000', 'Next',
  ].join('\n'));
  assert.deepEqual(result.issues.map(i => [i.code, i.line]), [['BAD_TIMING', 3], ['BAD_TIMING', 4]]);
  assert.deepEqual(result.cues.map(c => [c.line, c.text]), [[4, 'Next']]);
});

test('lists of clock times stay in SRT and WebVTT dialogue', () => {
  const times = '10:30, 12:00 and 14:00';
  const srt = clean(one(times, '00:00:03,000'));
  assert.equal(srt.cues[0].text, times);

  const vtt = clean([
    'WEBVTT', '', '00:00.000 --> 00:04.000', 'Departures:', times,
    '', '00:04.000 --> 00:06.000', 'Next stop',
  ].join('\n'));
  assert.deepEqual(vtt.cues.map(cue => [cue.line, cue.text]), [
    [3, 'Departures:\n' + times], [7, 'Next stop'],
  ]);
});

test('a missing arrow still reports bad timing and recovers the next cue', () => {
  for (const broken of ['00:01.000 00:02.000', '00:01. 00:02.000']) {
    const result = check([
      'WEBVTT', '', '00:00.000 --> 00:01.000', 'First',
      broken, 'Broken', '00:02.000 --> 00:03.000', 'Last',
    ].join('\n'));
    assert.deepEqual(result.cues.map(cue => cue.text), ['First', 'Last']);
    assert.deepEqual(result.issues.map(issue => [issue.code, issue.line]), [
      ['BAD_TIMING', 5], ['BAD_TIMING', 7],
    ]);
  }
});

test('a broken WebVTT timing without a blank line cannot become dialogue', () => {
  for (const broken of ['00:02 --> 00:04', 'bad --> 00:04.000']) {
    const result = check([
      'WEBVTT', '', '00:00.000 --> 00:02.000', 'Hello',
      broken, 'Broken', '', '00:04.000 --> 00:06.000', 'Later',
    ].join('\n'));
    assert.deepEqual(result.issues.map(i => [i.code, i.line]), [['BAD_TIMING', 5]]);
    assert.deepEqual(result.cues.map(c => [c.line, c.text]), [[3, 'Hello'], [8, 'Later']]);
  }
});

test('a raw WebVTT arrow ends the cue without discarding numeric dialogue', () => {
  const result = check('WEBVTT\n\n00:00.000 --> 00:02.000\n42\nA --> B');
  assert.deepEqual(result.issues.map(i => [i.code, i.line]), [['BAD_TIMING', 5]]);
  assert.equal(result.cues[0].text, '42');
});

test('escaped WebVTT arrows and literal SRT arrows stay in the cue', () => {
  const vtt = 'WEBVTT\n\n00:00.000 --> 00:02.000\nA --&gt; B\nA → B';
  assert.equal(clean(vtt).cues[0].text, 'A --&gt; B\nA → B');
  assert.equal(clean(one('A --> B')).cues[0].text, 'A --> B');
});

test('WebVTT ignores NOTE, STYLE and REGION blocks without shifting cue locations', () => {
  const vtt = [
    'WEBVTT', '',
    'NOTE production notes', 'This is a comment.', '',
    'STYLE', '::cue { color: yellow; }', '',
    'REGION', 'id:bottom', 'width:80%', '',
    '00:01:10.008 --> 00:01:11.999 region:bottom', 'Visible', '',
    'NOTE', 'No caption here.',
  ].join('\n');
  const { cues } = clean(vtt);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].line, 13);
  assert.equal(cues[0].startMs, 70008);
  assert.equal(cues[0].endMs, 71999);
  assert.equal(cues[0].text, 'Visible');
});

test('blank input is unknown and reports NO_CUES without a cue number', () => {
  const result = check('   \r\n\t\r\n');
  assert.equal(result.format, 'unknown');
  assert.deepEqual(result.cues, []);
  assert.deepEqual(codes(result), ['NO_CUES']);
  assert.equal(result.issues[0].cue, null);
});

test('a WebVTT file of only comments still identifies its format', () => {
  const result = check('WEBVTT\n\nNOTE nothing to display\n');
  assert.equal(result.format, 'vtt');
  assert.deepEqual(result.cues, []);
  assert.deepEqual(codes(result), ['NO_CUES']);
});

test('malformed timestamps have a source location and do not hide later cues', () => {
  const text = [
    '1', '00:00:00,000 --> oops', 'Broken', '',
    '2', '00:00:03,000 --> 00:00:04,000', 'Still here',
  ].join('\n');
  const result = check(text);
  assert.equal(result.issues.find(issue => issue.code === 'BAD_TIMING')?.line, 2);
  assert.ok(result.cues.some(cue => cue.text === 'Still here' && cue.line === 6));
});

test('a timing block without caption text reports EMPTY_TEXT', () => {
  const text = 'WEBVTT\n\n00:00.000 --> 00:01.000\n\n00:02.000 --> 00:03.000\nVisible\n';
  const result = check(text);
  assert.equal(result.issues.find(issue => issue.code === 'EMPTY_TEXT')?.cue, 1);
  assert.ok(result.cues.some(cue => cue.text === 'Visible'));
});

test('equal and reversed boundaries both report INVALID_RANGE', () => {
  for (const end of ['00:00:02,000', '00:00:01,999']) {
    const result = check('1\n00:00:02,000 --> ' + end + '\nCaption');
    assert.ok(codes(result).includes('INVALID_RANGE'), end);
    assert.ok(!codes(result).includes('READING_SPEED'), 'No rate for nonpositive duration');
  }
});

test('cues meeting exactly at a boundary have no overlap', () => {
  const result = clean('WEBVTT\n\n00:00.000 --> 00:01.000\nOne\n\n00:01.000 --> 00:02.000\nTwo');
  assert.equal(result.cues.length, 2);
});

test('one millisecond of overlap is enough to flag the later cue', () => {
  const result = check('WEBVTT\n\n00:00.000 --> 00:01.000\nOne\n\n00:00.999 --> 00:02.000\nTwo');
  assert.deepEqual(codes(result), ['OVERLAP']);
  assert.equal(result.issues[0].cue, 2);
  assert.equal(result.issues[0].line, 6);
});

test('a cue nested in a longer interval overlaps it', () => {
  const result = check('WEBVTT\n\n00:00.000 --> 00:06.000\nFirst\n\n00:01.000 --> 00:02.000\nSecond');
  assert.deepEqual(codes(result), ['OVERLAP']);
});

test('out-of-order cues are diagnosed in original input order', () => {
  const result = check('WEBVTT\n\n00:05.000 --> 00:06.000\nLater\n\n00:01.000 --> 00:03.000\nEarlier');
  assert.deepEqual(result.cues.map(cue => cue.startMs), [5000, 1000]);
  assert.equal(result.issues.find(issue => issue.code === 'OUT_OF_ORDER')?.cue, 2);
});

test('media duration is optional and an exact media end is allowed', () => {
  const text = one('End', '00:00:04,200');
  clean(text);
  clean(text, { durationMs: 4200 });
  assert.deepEqual(codes(check(text, { durationMs: 4199 })), ['PAST_END']);
});

test('default duration limits of 700 ms and 7000 ms are inclusive', () => {
  clean(one('A', '00:00:00,700'));
  clean(one('B', '00:00:07,000'));
  assert.deepEqual(codes(check(one('A', '00:00:00,699'))), ['TOO_SHORT']);
  assert.deepEqual(codes(check(one('B', '00:00:07,001'))), ['TOO_LONG']);
});

test('overriding duration limits applies only to the current call', () => {
  const text = one('Hello');
  assert.deepEqual(codes(check(text, { minDurationMs: 1001 })), ['TOO_SHORT']);
  assert.deepEqual(codes(check(text, { maxDurationMs: 999 })), ['TOO_LONG']);
  clean(text, { minDurationMs: 1000, maxDurationMs: 1000 });
  clean(text);
});

test('reading speed uses exact milliseconds, not rounded seconds or whole CPS', () => {
  clean(one('a'.repeat(20)));
  assert.deepEqual(codes(check(one('a'.repeat(21)))), ['READING_SPEED']);
  assert.deepEqual(codes(check(one('a'.repeat(20), '00:00:00,999'))), ['READING_SPEED']);
  clean(one('a'.repeat(30), '00:00:01,500'));
});

test('width applies to each line independently and accepts 42 Latin columns', () => {
  clean(one('a'.repeat(42) + '\n' + 'b'.repeat(42), '00:00:05,000'));
  const result = check(one('a'.repeat(43), '00:00:03,000'));
  assert.deepEqual(codes(result), ['LINE_WIDTH']);
});

test('Chinese characters count as two columns but one character for reading speed', () => {
  clean(one('四川'), { maxLineWidth: 4, maxCps: 2 });
  assert.deepEqual(codes(check(one('四川A'), { maxLineWidth: 4 })), ['LINE_WIDTH']);
  clean(one('山'.repeat(21), '00:00:02,000'));
  assert.deepEqual(codes(check(one('山'.repeat(22), '00:00:02,000'))), ['LINE_WIDTH']);
});

test('combining accents and emoji sequences are measured as graphemes for speed', () => {
  clean(one('e\u0301'), { maxCps: 1, maxLineWidth: 1 });
  clean(one('👩🏽‍🚀'), { maxCps: 1 });
  assert.deepEqual(codes(check(one('👩🏽‍🚀a'), { maxCps: 1 })), ['READING_SPEED']);
});

test('WebVTT numeric references form graphemes before speed and width checks', () => {
  const timing = 'WEBVTT\n\n00:00.000 --> 00:01.000\n';
  const encoded = '&#X4E2D;&#X1F469;&#X1F3FD;&#X200D;&#X1F680;';
  const { cues } = clean(timing + encoded, { maxCps: 2, maxLineWidth: 4 });
  assert.equal(cues[0].text, encoded);
  const limits = { maxCps: 1, maxLineWidth: 3 };
  assert.deepEqual(check(timing + encoded, limits).issues, check(timing + '中👩🏽‍🚀', limits).issues);
});

test('zero-padded decimal and hexadecimal references count like literal SRT text', () => {
  const encoded = '&#00000065;&#x00004E2D;';
  const limits = { maxCps: 2, maxLineWidth: 3 };
  clean(one(encoded), limits);
  assert.deepEqual(codes(check(one(encoded + 'B'), limits)), ['LINE_WIDTH', 'READING_SPEED']);
});

test('invalid numeric references remain literal text', () => {
  for (const raw of ['&#XD800;', '&#X110000;', '&#0001114112;']) {
    assert.deepEqual(codes(check(one(raw), { maxLineWidth: 1 })), ['LINE_WIDTH']);
  }
});

test('formatting tags do not consume reading time or visible columns', () => {
  clean(one('<b><i>Hi</i></b>'), { maxCps: 2, maxLineWidth: 2 });
  clean('WEBVTT\n\n00:00.000 --> 00:01.000\n<v Mei><c.red>山</c></v>', {
    maxCps: 1,
    maxLineWidth: 2,
  });
});

test('line count is configurable and two lines are allowed by default', () => {
  clean(one('A\nB'));
  assert.deepEqual(codes(check(one('A\nB'), { maxLines: 1 })), ['LINE_COUNT']);
  assert.deepEqual(codes(check(one('A\nB\nC'))), ['LINE_COUNT']);
  clean(one('A\nB\nC'), { maxLines: 3 });
});

test('independent errors and warnings are counted together for the same cue', () => {
  const result = check(one('abcdef', '00:00:00,500'), {
    durationMs: 499,
    maxLineWidth: 5,
    maxCps: 10,
  });
  assert.deepEqual(codes(result), ['LINE_WIDTH', 'PAST_END', 'READING_SPEED', 'TOO_SHORT']);
  assert.deepEqual(result.summary, { cues: 1, errors: 1, warnings: 3 });
  assert.ok(result.issues.every(issue => issue.cue === 1));
});
