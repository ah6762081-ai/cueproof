/**
 * @typedef {{ durationMs?: number, minDurationMs?: number, maxDurationMs?: number,
 *   maxCps?: number, maxLineWidth?: number, maxLines?: number }} LintOptions
 * @typedef {{ index: number, line: number, startMs: number, endMs: number, text: string }} Cue
 * @typedef {{ code: string, severity: 'warning'|'error', line: number,
 *   cue: number|null, message: string, messageZh: string }} Issue
 * @typedef {{ format: 'srt'|'vtt'|'unknown', cues: Cue[], issues: Issue[],
 *   summary: { cues: number, errors: number, warnings: number } }} LintResult
 */

const warnings = new Set(['TOO_SHORT', 'TOO_LONG', 'READING_SPEED', 'LINE_WIDTH', 'LINE_COUNT']);
const segmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('und', { granularity: 'grapheme' }) : null;

// Match complete timestamps. A missing hours field is legal only in WebVTT.
const srtStamp = /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/;
const vttStamp = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/;

function milliseconds(token, vtt) {
  const match = (vtt ? vttStamp : srtStamp).exec(token);
  if (!match) return null;
  const [, h = '0', m, s, ms] = match;
  const value = +h * 3600000 + +m * 60000 + +s * 1000 + +ms;
  return Number.isSafeInteger(value) ? value : null;
}

function timing(line, vtt) {
  const tokens = line.split(/[ \t]+/);
  if (tokens.length < 3 || tokens[1] !== '-->') return null;
  const startMs = milliseconds(tokens[0], vtt);
  const endMs = milliseconds(tokens[2], vtt);
  if (startMs === null || endMs === null) return null;
  // Allow WebVTT settings and SRT position metadata without treating them as text.
  const setting = vtt ? /^[a-zA-Z][\w-]*:[^\s>]+$/ : /^[XY][12]:\d+$/i;
  for (let i = 3; i < tokens.length; i++) {
    if (!setting.test(tokens[i])) return null;
  }
  return { startMs, endMs };
}

// A second timing-like line in the same block usually means a missing blank line.
function resemblesTiming(line, vtt = false) {
  // WebVTT reserves the raw arrow even if the timestamp before it is malformed.
  if (vtt && line.includes('-->')) return true;
  if (!/^\d+:\d+[:.,]/.test(line)) return false;
  if (line.includes('->') || line.includes('→')) return true;
  // Without an arrow, look for a third time component on either side.
  // A list of clock times such as "10:30, 12:00" is ordinary dialogue.
  const pair = /^[\d:,.]+[ \t-]+\d+:[\d:,.]*/.exec(line);
  return pair !== null && /:\d+[:.,]\d/.test(pair[0]);
}

function timingCandidate(line) {
  return line.includes('-->') || resemblesTiming(line) || /^\d+:\d+:\d+[,.]\d+/.test(line);
}

const entities = { amp: '&', lt: '<', gt: '>', nbsp: ' ', lrm: '', rlm: '', quot: '"', apos: "'" };

function visibleText(raw) {
  return raw
    .replace(/<br[ \t]*\/?>/gi, '\n')
    .replace(/<\/?(?:b|i|u|s|strike|strong|em|font|span|c|v|ruby|rt|lang)(?:[. \t][^<>\n]*)?>/gi, '')
    .replace(/<(?:\d{2,}:)?\d\d:\d\d\.\d{3}>|\{\\[^{}\n]*\}/g, '')
    .replace(/&(amp|lt|gt|nbsp|lrm|rlm|quot|apos|#\d+|#[xX][\da-fA-F]+);/g, (all, key) => {
      if (key[0] !== '#') return entities[key];
      // Numeric references may have leading zeros, so check the decoded value.
      const cp = Number(key.slice(1).replace(/^x/i, '0x'));
      return cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : all;
    })
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '');
}

// Approximate display columns, with East Asian ambiguous characters left narrow.
const wide = /[\u1100-\u115F\u2329\u232A\u2E80-\u303E\u3040-\uA4CF\uA960-\uA97C\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF01-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18DFF}\u{1B000}-\u{1B2FF}\u{20000}-\u{3FFFD}\uFE0F\u20E3\p{Emoji_Presentation}]/u;

function measure(row) {
  if (/^[\x20-\x7E]*$/.test(row)) return { count: row.length, width: row.length };
  let count = 0;
  let width = 0;
  let windowSize = 2048;
  // Segment bounded chunks: some older ICU versions copy the whole input per step.
  // Keep the last cluster open across boundaries, even for an emoji ZWJ sequence.
  for (let start = 0; start < row.length;) {
    let end = Math.min(start + windowSize, row.length);
    if (end < row.length && /[\uD800-\uDBFF]/.test(row[end - 1])) end--;
    const chunk = row.slice(start, end);
    const pieces = segmenter ? segmenter.segment(chunk) : chunk;
    let next = end;
    for (const piece of pieces) {
      const cluster = typeof piece === 'string' ? piece : piece.segment;
      if (segmenter && end < row.length && piece.index + cluster.length === chunk.length) {
        // A single pathological cluster may span thousands of combining marks.
        // Grow geometrically until at least one complete cluster fits.
        if (piece.index === 0) windowSize *= 2;
        next = start + piece.index;
        break;
      }
      if (!/^\p{Default_Ignorable_Code_Point}+$/u.test(cluster)) {
        count++;
        width += wide.test(cluster) ? 2 : 1;
      }
      if (windowSize > 2048) {
        windowSize = 2048;
        next = start + cluster.length;
        break;
      }
    }
    start = next;
  }
  return { count, width };
}

/**
 * Lint a complete SRT or WebVTT string. Times and duration thresholds use milliseconds.
 * Cue numbers follow parsed file order. Lines and cue numbers are one-based.
 * Text is the original payload with normalized line endings, never sanitized HTML.
 * Reading speed counts visible grapheme clusters including interior spaces.
 * Older runtimes without Intl.Segmenter fall back to Unicode code points.
 *
 * @param {string} text
 * @param {LintOptions} [options]
 * @returns {LintResult}
 */
export function lint(text, {
  durationMs, minDurationMs = 700, maxDurationMs = 7000,
  maxCps = 20, maxLineWidth = 42, maxLines = 2,
} = {}) {
  if (typeof text !== 'string') throw new TypeError('Subtitle text must be a string.');
  const limits = { minDurationMs, maxDurationMs, maxCps, maxLineWidth, maxLines };
  if (durationMs !== undefined) limits.durationMs = durationMs;
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(name + ' must be a finite nonnegative number.');
  }

  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const clean = lines.map(line => line.trim());
  const first = clean.findIndex(Boolean);
  const vtt = first >= 0 && /^WEBVTT(?:[ \t]|$)/.test(clean[first]);
  const srt = !vtt && clean.some(timingCandidate);
  /** @type {Cue[]} */
  const cues = [];
  /** @type {Issue[]} */
  const issues = [];
  function report(code, line, cue, message, messageZh) {
    issues.push({ code, severity: warnings.has(code) ? 'warning' : 'error', line, cue, message, messageZh });
  }

  function check(cue) {
    const { startMs, endMs, index, line, text: raw } = cue;
    const add = (code, en, zh) => report(code, line, index, en, zh);
    const duration = endMs - startMs;
    if (duration <= 0) {
      add('INVALID_RANGE', 'End time must be after start time.', '结束时间必须晚于开始时间。');
    }
    if (index > 1 && startMs < cues[index - 2].startMs) {
      add('OUT_OF_ORDER', 'This cue starts before the preceding cue.', '本条字幕的开始时间早于上一条。');
    }
    if (durationMs !== undefined && (startMs > durationMs || endMs > durationMs)) {
      add('PAST_END', 'Cue extends beyond the media duration.', '字幕时间超出媒体时长。');
    }
    if (duration > 0 && duration < minDurationMs) {
      add('TOO_SHORT', 'Cue lasts ' + duration + ' ms, below ' + minDurationMs + ' ms.',
        '字幕仅显示 ' + duration + ' 毫秒，短于 ' + minDurationMs + ' 毫秒。');
    }
    if (duration > maxDurationMs) {
      add('TOO_LONG', 'Cue lasts ' + duration + ' ms, above ' + maxDurationMs + ' ms.',
        '字幕显示 ' + duration + ' 毫秒，超过 ' + maxDurationMs + ' 毫秒。');
    }

    const rows = visibleText(raw).split(/\r\n?|\n/);
    let total = 0, widest = 0;
    for (const row of rows) {
      const { count, width } = measure(row.trim());
      total += count;
      widest = Math.max(widest, width);
    }
    if (total === 0) {
      add('EMPTY_TEXT', 'Cue has no visible text.', '字幕没有可见文字。');
      return;
    }
    if (duration > 0 && total * 1000 / duration > maxCps) {
      const amount = total === 1 ? '1 character' : total + ' characters';
      add('READING_SPEED', 'Reading ' + amount + ' in ' + duration + ' ms exceeds ' + maxCps + ' characters/s.',
        duration + ' 毫秒内需阅读 ' + total + ' 个字符，超过每秒 ' + maxCps + ' 个字符的上限。');
    }
    if (widest > maxLineWidth) {
      add('LINE_WIDTH', 'Widest line uses ' + widest + (widest === 1 ? ' column' : ' columns') + ', above ' + maxLineWidth + '.',
        '最长一行占 ' + widest + ' 列，超过上限 ' + maxLineWidth + '。');
    }
    if (rows.length > maxLines) {
      add('LINE_COUNT', 'Cue has ' + rows.length + (rows.length === 1 ? ' line' : ' lines') + ', above ' + maxLines + '.',
        '字幕共 ' + rows.length + ' 行，超过上限 ' + maxLines + '。');
    }
  }

  // Process blank-line-delimited blocks. Recover at subsequent timing lines so
  // that a single broken cue cannot silently consume the rest of the file.
  for (let i = first; (vtt || srt) && i >= 0 && i < lines.length;) {
    if (!clean[i]) { i++; continue; }
    let end = i + 1;
    while (end < lines.length && clean[end]) end++;
    let at = i;
    i = end;
    let needsSeparator = vtt && at === first;
    if (needsSeparator) {
      while (at < end && !timingCandidate(clean[at])) at++;
    } else if (vtt && at + 1 < end && !clean[at].includes('-->') && timing(clean[at + 1], true)) {
      // A valid second-line timing takes precedence over a timestamp-like ID or block keyword.
      at++;
    } else if (vtt && /^(?:NOTE(?:[ \t]|$)|STYLE$|REGION$)/.test(clean[at])) {
      continue;
    } else if (at + 1 < end && !timingCandidate(clean[at])) {
      at++;
    }

    while (at < end) {
      const times = timing(clean[at], vtt);
      let next = at + 1;
      while (next < end && !resemblesTiming(clean[next], vtt)) next++;
      let stop = next;
      if (next < end && stop > at + 1 && /^\d+$/.test(clean[stop - 1])) {
        // Only infer a numeric WebVTT ID before a valid timing, or we may lose dialogue.
        if (!vtt || timing(clean[next], true)) stop--;
      }
      if (!times) {
        report('BAD_TIMING', at + 1, null, 'Missing or malformed cue timing.', '字幕时间码缺失或格式有误。');
      } else {
        const index = cues.length + 1;
        if (needsSeparator) {
          report('BAD_TIMING', at + 1, index, 'Expected a blank line before this cue.', '此条字幕前缺少空行。');
        }
        const cue = { index, line: at + 1, ...times, text: lines.slice(at + 1, stop).join('\n') };
        cues.push(cue);
        check(cue);
      }
      needsSeparator = true;
      at = next;
    }
  }

  // Sweep in chronological order to catch nested ranges and avoid false
  // overlaps on reordered, disjoint cues. Touching endpoints are allowed.
  const intervals = cues.filter(cue => cue.endMs > cue.startMs).sort((a, b) => a.startMs - b.startMs);
  let active;
  for (const cue of intervals) {
    if (active && cue.startMs < active.endMs) {
      report('OVERLAP', cue.line, cue.index, 'Overlaps cue ' + active.index + '.',
        '与第 ' + active.index + ' 条字幕时间重叠。');
    }
    if (!active || cue.endMs > active.endMs) active = cue;
  }
  if (!cues.length) {
    report('NO_CUES', Math.max(1, first + 1), null, 'No readable subtitle cues found.', '未找到可解析的字幕。');
  }
  issues.sort((a, b) => a.line - b.line);
  const errors = issues.filter(issue => issue.severity === 'error').length;
  return {
    format: vtt ? 'vtt' : srt ? 'srt' : 'unknown', cues, issues,
    summary: { cues: cues.length, errors, warnings: issues.length - errors },
  };
}
