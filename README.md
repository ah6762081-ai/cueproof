# CueProof

**Check SRT and WebVTT subtitles before publishing a video.** CueProof flags timing errors, hard-to-read lines, and captions that outlast the final cut. It runs in a browser or a terminal with no network services or package installation.

[中文使用指南](README.zh-CN.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

![The built-in example shows a 300 ms overlap and a short cue. Selecting either issue jumps to its line.](docs/preview.png)

## Start without installing anything

[Download CueProof as a ZIP](https://github.com/ah6762081-ai/cueproof/archive/refs/heads/main.zip), extract it, and open **offline/cueproof.html**. The standalone file includes the checks and both languages. You can copy that one file to a different device.

## Run from source

With Node.js 22 or 24, run these commands from the project root.

```sh
node scripts/serve.mjs
```

Visit <http://127.0.0.1:4173/>. Choose **EN** for English, load the example, then select an issue to highlight its timestamp. Change the start of the second cue from `00:00:02,900` to `00:00:03,200`. Use Ctrl+Enter or ⌘+Enter. The overlap disappears and the short-cue warning remains. Use **Save copy** to download your edits as UTF-8 with LF line endings. The app leaves the original file untouched.

To create a single HTML file you can take offline, run `node scripts/build.mjs`. Open `dist/cueproof.html` in a modern browser. The build embeds the CSS and JavaScript with content hashes. You can also serve the source files over HTTP.

## Check subtitles from the terminal

```sh
node bin/cueproof.mjs --strict examples/tea.srt
node bin/cueproof.mjs --lang zh --duration 5.9 examples/tea.srt
node bin/cueproof.mjs --json examples/overlap.vtt
```

The last example intentionally exits with status 1. Cue 2 begins at 1.950 s, while cue 1 ends at 2.100 s. The second cue lasts 600 ms. The report identifies both problems on line 8.

| Option | Meaning | Default |
| --- | --- | --- |
| `--duration` | Video length in seconds, rounded to the nearest millisecond. Half milliseconds round up, so `2.0035` becomes 2004 ms. `.750` and `0.750` both mean 750 ms. | Omitted |
| `--min-ms`, `--max-ms` | Shortest and longest allowed exposure in milliseconds | 700, 7000 |
| `--max-cps` | Visible graphemes per second | 20 |
| `--width` | Display columns per line | 42 |
| `--lines` | Lines per cue | 2 |
| `--lang` | Terminal messages in `en` or `zh` | en |
| `--strict` | Fail on warnings as well as errors | Off |
| `--json` | Print an array of reports with each source filename | Off |

Use positive whole numbers for `--min-ms`, `--max-ms`, `--width` and `--lines`. Trailing decimal zeros are allowed (`2.0`), but any nonzero fractional digit is an input error. For a fractional reading speed, use `--max-cps 12.5`.

Pass multiple file paths to check a batch with the same limits. Use `-` once for UTF-8 standard input. Status **0** means the selected policy passed, **1** means a check failed, and **2** indicates a usage, input, or encoding error.

If an input contains invalid UTF-8 or a NUL character, the CLI names the failing file (`-` for stdin) on standard error, exits with status **2**, and prints no partial JSON. Check the source encoding first. For UTF-16 subtitles, reopen the original as UTF-16 and save a UTF-8 copy.

### CI example

Run this from a checkout in a video project that vendors CueProof under `tools/cueproof`. Replace the sample glob with your caption paths. Set different duration values in separate calls when films have different running times.

```sh
node tools/cueproof/bin/cueproof.mjs --strict --duration 54 captions/episode-01/*.vtt
```

## Use the library

```js
import { lint } from './src/core.mjs';

const text = 'WEBVTT\n\n00:00.000 --> 00:02.000\n清晨';
const report = lint(text, { durationMs: 1900 });
console.log(report.issues[0].code);     // PAST_END
console.log(report.issues[0].line);     // 3
console.log(report.issues[0].messageZh);
```

The library accepts a complete subtitle string and optional numeric limits named `durationMs`, `minDurationMs`, `maxDurationMs`, `maxCps`, `maxLineWidth`, and `maxLines`. Times in the library use milliseconds. Each report includes the detected format, parsed cues, issues in line order, and a summary. Lines and parsed cue indices start at 1.

| Severity | Codes |
| --- | --- |
| Errors | `NO_CUES`, `BAD_TIMING`, `EMPTY_TEXT`, `INVALID_RANGE`, `OVERLAP`, `OUT_OF_ORDER`, `PAST_END` |
| Warnings | `TOO_SHORT`, `TOO_LONG`, `READING_SPEED`, `LINE_WIDTH`, `LINE_COUNT` |

## Scope and privacy

- Use UTF-8 SRT with comma milliseconds or WebVTT with a `WEBVTT` header and dot milliseconds. Numbered or unnumbered SRT, WebVTT cue IDs, and common style tags are supported. WebVTT notes, style and region blocks are skipped.
- A WebVTT cue ID can start with a timestamp or use a word like `NOTE`, `STYLE` or `REGION`. Put the timing line directly below the ID. The ID cannot contain `-->`.
- WebVTT reserves `-->` for timing lines. To display a literal arrow in dialogue, write `A --&gt; B` or use `A → B`. If you see `BAD_TIMING` on a time range, check the milliseconds and the blank line before the cue.
- Adjacent cues may touch. Overlap is treated as an error for a single reading track. A deliberately layered conversation may be valid WebVTT and still trigger this check.
- Reading speed counts visible graphemes including spaces inside each line. Common formatting tags are ignored. CJK and most emoji take two display columns. Actual line wrapping depends on the player's font. Older browsers without `Intl.Segmenter` fall back to code points.
- The checker does not analyze audio, identify speakers, verify translations, or implement every WebVTT conformance rule. The defaults are adjustable editorial heuristics.
- Subtitle data stays on the device. **Exported JSON includes caption text**, including its original markup. Treat it as plain text and review it before sharing.

## Development

Run `node --test` for the parser and CLI suites. Build the standalone app with `node scripts/build.mjs`. The source and tests use only standard Node and browser APIs. The package is marked private to avoid accidental registry publication. The code is distributed under the MIT license.
