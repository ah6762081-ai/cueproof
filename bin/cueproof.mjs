#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { lint } from '../src/core.mjs';

const help = `CueProof · local subtitle checks
Usage: cueproof [options] <file.srt|file.vtt|-> [...]

  --duration SEC     Media length in seconds, e.g. 60.125
  --min-ms N         Minimum cue duration in milliseconds (700)
  --max-ms N         Maximum cue duration in milliseconds (7000)
  --max-cps N        Maximum visible graphemes per second (20)
  --width N          Maximum display columns per line (42)
  --lines N          Maximum lines per cue (2)
  --strict           Return 1 for warnings too
  --json             Emit an array of reports including subtitle text
  --lang en|zh       Terminal language (en)
  -h, --help         Show this help

Use - once for UTF-8 stdin, or -- before a filename starting with a dash.
Exit codes: 0 passed, 1 check failed, 2 usage, decoding or input error.`;

const thresholds = {
  duration: 'durationMs', 'min-ms': 'minDurationMs', 'max-ms': 'maxDurationMs',
  'max-cps': 'maxCps', width: 'maxLineWidth', lines: 'maxLines'
};

function roundedDurationMs(raw) {
  // Use the fourth decimal digit directly. In binary, 2.0035 * 1000 falls below 2003.5.
  const [seconds, fraction = ''] = raw.split('.');
  const digits = fraction.padEnd(4, '0');
  const ms = Number(seconds) * 1000 + Number(digits.slice(0, 3));
  return digits[3] >= '5' ? ms + 1 : ms;
}

function optionsForLint(flags) {
  const opts = {};
  for (const [key, option] of Object.entries(thresholds)) {
    const raw = flags[key];
    if (raw === undefined) continue;
    const decimal = key === 'duration' || key === 'max-cps';
    // Accept .750 and 1. as in the editor, keeping the CLI's extra precision.
    const format = key === 'duration' ? /^(?:\d+(?:\.\d*)?|\.\d+)$/ : /^\d+(?:\.\d+)?$/;
    const value = Number(raw);
    if (!format.test(raw) || value <= 0 ||
        value > Number.MAX_SAFE_INTEGER / 1000 || (!decimal && !Number.isInteger(value))) {
      throw new Error('Invalid value for --' + key);
    }
    opts[option] = key === 'duration' ? roundedDurationMs(raw) : value;
    if (opts[option] === 0) throw new Error('Duration below one millisecond');
  }
  if ((opts.minDurationMs ?? 700) > (opts.maxDurationMs ?? 7000)) {
    throw new Error('Minimum duration exceeds maximum duration');
  }
  return opts;
}

function describe({ file, summary, issues }, zh) {
  const { cues, errors, warnings } = summary;
  const label = JSON.stringify(file);
  const counts = zh ? `${cues} 条字幕，${errors} 个错误，${warnings} 个提醒` :
    `${cues} cues, ${errors} errors, ${warnings} warnings`;
  const rows = issues.map(({ line, severity, code, message, messageZh }) => {
    const level = zh ? (severity === 'error' ? '错误' : '提醒') : severity;
    return `  ${line}  ${level}  ${code}  ${zh ? messageZh : message}`;
  });
  return [label + '  ' + counts, ...rows].join('\n');
}

function main() {
  const numbers = Object.fromEntries(Object.keys(thresholds).map(k => [k, { type: 'string' }]));
  const { values, positionals } = parseArgs({
    options: { ...numbers, json: { type: 'boolean' }, strict: { type: 'boolean' },
      lang: { type: 'string', default: 'en' }, help: { type: 'boolean', short: 'h' } },
    allowPositionals: true
  });
  if (values.help) { console.log(help); return 0; }
  if (!positionals.length) throw new Error('Provide a subtitle file or use - for stdin');
  if (positionals.filter(x => x === '-').length > 1) throw new Error('Use stdin only once');
  if (!['zh', 'en'].includes(values.lang)) throw new Error('Expected --lang en or zh');
  const opts = optionsForLint(values);
  const reports = positionals.map(file => {
    const input = readFileSync(file === '-' ? 0 : file);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(input);
    } catch (err) {
      if (err.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw err;
      const hint = values.lang === 'zh' ? '包含无效的 UTF-8 字节，请检查原文件编码并另存为 UTF-8。' :
        'contains invalid UTF-8. Check the source encoding and save a UTF-8 copy.';
      throw new Error(JSON.stringify(file) + ' ' + hint);
    }
    // Match browser file imports. BOM-less UTF-16 can decode as UTF-8 with embedded NULs.
    if (text.includes('\0')) {
      const hint = values.lang === 'zh' ? '含有 NUL 字符，请保存为不含空字符的 UTF-8 字幕。' :
        'contains NUL characters. Save the subtitles as UTF-8 without NULs.';
      throw new Error(JSON.stringify(file) + ' ' + hint);
    }
    return { file, ...lint(text, opts) };
  });
  console.log(values.json ? JSON.stringify(reports, null, 2) :
    reports.map(report => describe(report, values.lang === 'zh')).join('\n'));
  return reports.some(({ summary }) => summary.errors || (values.strict && summary.warnings)) ? 1 : 0;
}
try {
  process.exitCode = main();
} catch (err) {
  console.error('cueproof:', err.message, '\nRun cueproof --help for usage.');
  process.exitCode = 2;
}
