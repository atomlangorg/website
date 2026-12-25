// The editor, and running what's in it. Nothing else on the page needs this.

const $ = (id) => document.getElementById(id);
const source = $('source');
const highlight = $('highlight');
const marks = $('marks');
const runButton = $('run');
const autoRun = $('auto-run');
const result = $('result');

// Compiler

// The compiler is only downloaded once someone looks like they'll use it.
let compiler;
function loadCompiler() {
  compiler ??= WebAssembly.compileStreaming(fetch('atom.wasm')).catch((error) => {
    // Lets the next run try again.
    compiler = undefined;
    throw error;
  });
  return compiler;
}

let worker;
// The run that hasn't finished or been stopped yet, which has a timer for
// saying that it's waiting, and one for its limit if it has one.
let current;

// Why a program stopped early, by `Stop`'s codes in Atom's `src/wasm.rs`,
// along with the ways that don't have one.
const STOPS = {
  1: ['Stopped by `exit`', 'The program called `exit`, or something it used did, such as `!!` on an option that’s `none`.'],
  2: ['Too big for its type', 'Arithmetic gave a result that its type can’t hold, so the program stopped.'],
  3: ['Divided by zero', 'Dividing by zero has no answer, so the program stopped.'],
  4: ['Shifted too far', 'An integer can only be shifted by 0 up to one less than its width, so the program stopped.'],
  5: ['Out of memory', 'The program tried to use more than the 1 GB of memory it can have here.'],
  stack: ['Out of stack', 'Functions called each other too many times without returning. Check that any recursion ends.'],
  crash: ['The program crashed', 'It used memory that it hadn’t allocated.'],
};

// How long to wait after a change before trying the program, so it isn't tried
// in the middle of a word.
const TYPING_PAUSE = 300;
// How long a program that nobody asked to run can take. Half-written programs
// can easily run forever.
const AUTO_RUN_LIMIT = 5000;

// Runs the program, replacing any that's already running. The `mode` is `asked`
// if someone asked for it, `auto` if it's because of a change, or `check` to
// only look for errors.
async function run(mode) {
  clearTimeout(changeTimer);
  cancel();
  const run = { source: source.value };
  current = run;
  if (mode !== 'check') {
    // Most programs finish before this would be read.
    run.timer = setTimeout(() => {
      run.isShown = true;
      runButton.textContent = 'Stop';
      // It would've finished by now if it still had the errors from before.
      if (worker) setErrors([]);
      show('', element('p', worker ? 'Running…' : 'Downloading the compiler…'));
    }, 150);
  }

  try {
    const module = await loadCompiler();
    if (current !== run) return;
    worker ??= new Worker('worker.js');
    if (mode !== 'asked') run.limit = setTimeout(() => reachLimit(mode), AUTO_RUN_LIMIT);
    const finished = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = () => reject(new Error('the worker didn’t start'));
      worker.postMessage({ module, source: run.source, onlyCheck: mode === 'check' });
    });
    finish();
    const errors = finished.errors ?? [];
    // If it's changed since, the errors could be in the wrong places, and it's
    // about to be tried again anyway.
    if (source.value === run.source) setErrors(errors);
    if (mode !== 'check') showResult(finished, run.source);
  } catch (error) {
    if (current !== run) return;
    cancel();
    if (mode === 'check') return;
    showMessage('Couldn’t load the compiler', `Check your connection, then run it again. (${error.message})`);
  }
}

function finish() {
  clearTimeout(current.timer);
  clearTimeout(current.limit);
  current = undefined;
  runButton.textContent = 'Run';
}

// Ends the program that's running, if there is one. Only ending its worker can
// do that, so nothing more is heard from it.
function cancel() {
  if (!current) return;
  worker?.terminate();
  worker = undefined;
  finish();
}

function stop() {
  cancel();
  showMessage('Stopped', 'You stopped the program before it finished.');
}

function reachLimit(mode) {
  cancel();
  if (mode === 'check') return;
  showMessage(
    'Took too long',
    `It was stopped after ${AUTO_RUN_LIMIT / 1000} seconds, since it ran by itself. Press Run to give it as long as it needs.`,
  );
}

// Tries the program once there's a pause in changing it.
let changeTimer;
function tryAfterPause() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    if (autoRun.checked) {
      run('auto');
    } else if (current) {
      // Someone asked for what's running, so checking waits for it.
      tryAfterPause();
    } else {
      run('check');
    }
  }, TYPING_PAUSE);
}

// Result

// An element holding `text`, where anything in backticks is code.
function element(tag, text) {
  const parts = text.split('`').map((part, index) => {
    if (index % 2 === 0) return part;
    const code = document.createElement('code');
    code.textContent = part;
    return code;
  });
  const element = document.createElement(tag);
  element.append(...parts);
  return element;
}

function show(kind, ...children) {
  result.className = kind;
  result.replaceChildren(...children);
}

function showMessage(title, text) {
  show('', element('h2', title), element('p', text));
}

// Shows what running `text` gave.
function showResult({ value, compileTime, runTime, stop, errors, compilerError }, text) {
  if (errors) {
    showErrors(errors, text);
  } else if (compilerError) {
    showMessage('The compiler crashed', `That’s a bug in Atom, not in your program. (${compilerError})`);
  } else if (stop) {
    showMessage(...STOPS[stop]);
  } else {
    const number = element('p', value.replace('-', '−'));
    number.className = 'value';
    number.style.setProperty('--digits', value.length);
    const timing = element('p', `Compiled in ${milliseconds(compileTime)} and ran in ${milliseconds(runTime)}.`);
    timing.className = 'timing';
    show('returned', element('h2', '`main` returned'), number, timing);
  }
}

function milliseconds(time) {
  if (time < 0.1) return 'under 0.1 ms';
  return time < 10 ? `${time.toFixed(1)} ms` : `${Math.round(time)} ms`;
}

function showErrors(errors, text) {
  const list = document.createElement('ol');
  for (const error of errors) {
    const { file, span, message } = error;
    const item = document.createElement('li');
    if (span) {
      const before = text.slice(0, span[0]).split('\n');
      const place = document.createElement('button');
      place.type = 'button';
      place.textContent = `Line ${before.length}, column ${before.at(-1).length + 1}`;
      place.onclick = () => {
        source.focus();
        // The error moves when what's before it changes.
        source.setSelectionRange(...error.span);
      };
      item.append(place);
    } else if (file !== '/main') {
      item.append(element('p', `In \`${file}\``));
    }
    item.append(element('p', message));
    list.append(item);
  }
  const title = errors.length === 1 ? '1 error' : `${errors.length} errors`;
  show('', element('h2', title), list);
}

// Errors in the editor

// The errors shown in the editor, which are the ones with a place in it.
let shownErrors = [];

function setErrors(errors) {
  shownErrors = errors.filter(({ span }) => span).sort((a, b) => a.span[0] - b.span[0]);
  drawErrors();
}

// Underlines each error, with its message after the end of the line it starts
// on.
function drawErrors() {
  const pieces = [];
  let lineStart = 0;
  for (const line of shownErrors.length ? source.value.split('\n') : []) {
    const lineEnd = lineStart + line.length;
    const messages = [];
    let end = lineStart;
    for (const { span: [from, to], message } of shownErrors) {
      const startsHere = from >= lineStart && from <= lineEnd;
      if (startsHere) messages.push(message);
      if (!startsHere && (from > lineEnd || to <= lineStart)) continue;
      // Errors can overlap.
      const start = Math.max(from, end);
      const stop = Math.min(to, lineEnd);
      const marked = document.createElement('mark');
      if (start < stop) {
        marked.textContent = line.slice(start - lineStart, stop - lineStart);
      } else if (startsHere && from >= end) {
        // One of nothing, such as at the end, still needs something to
        // underline.
        marked.textContent = ' ';
        marked.className = 'empty';
      } else {
        continue;
      }
      pieces.push(line.slice(end - lineStart, start - lineStart), marked);
      end = Math.max(start, stop);
    }
    pieces.push(line.slice(end - lineStart));
    if (messages.length) {
      const more = messages.length > 1 ? ` (and ${messages.length - 1} more)` : '';
      const message = element('span', messages[0] + more);
      message.className = 'message';
      pieces.push(message);
    }
    pieces.push('\n');
    lineStart = lineEnd + 1;
  }
  marks.replaceChildren(...pieces);
}

// Keeps errors with the code they're about when `before` changes to `after`,
// and forgets the ones in what changed. They'd otherwise all flicker whenever
// something is typed.
function moveErrors(before, after) {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  let same = 0;
  while (same < shortest - start && before.at(-1 - same) === after.at(-1 - same)) same++;
  const end = before.length - same;
  const moved = after.length - before.length;

  shownErrors = shownErrors.filter(({ span }) => span[1] < start || span[0] > end);
  for (const error of shownErrors) {
    if (error.span[0] > end) error.span = error.span.map((index) => index + moved);
  }
  drawErrors();
}

// Highlighting

const TOKENS =
  /(?<comment>\/\/.*|\/\*)|(?<n>\b\d+\b)|(?<keyword>\b(?:alias|borrowing|break|choice|consuming|continue|else|false|fn|group|if|impl|keeping|let|loop|match|primitive|require|return|self|Self|static|trait|true|use|var)\b)|(?<t>\b[A-Z]\w*)/g;

// Where the block comment that starts at `start` ends. They can be nested.
function commentEnd(text, start) {
  const delimiters = /\/\*|\*\//g;
  delimiters.lastIndex = start;
  let depth = 0;
  for (let found; (found = delimiters.exec(text)); ) {
    depth += found[0] === '/*' ? 1 : -1;
    if (depth === 0) return delimiters.lastIndex;
  }
  return text.length;
}

function updateHighlight() {
  const text = source.value;
  const pieces = [];
  let end = 0;
  TOKENS.lastIndex = 0;
  for (let found; (found = TOKENS.exec(text)); ) {
    const { comment, n, t } = found.groups;
    if (comment === '/*') TOKENS.lastIndex = commentEnd(text, found.index);
    const token = document.createElement(comment ? 'i' : 'b');
    token.textContent = text.slice(found.index, TOKENS.lastIndex);
    if (n) token.className = 'n';
    if (t) token.className = 't';
    pieces.push(text.slice(end, found.index), token);
    end = TOKENS.lastIndex;
  }
  // A line break at the very end needs something after it to take up space.
  highlight.replaceChildren(...pieces, text.slice(end), ' ');
}

// Editing

// Types `text` over what's selected. Unlike setting the value, it can be
// undone.
function type(text) {
  document.execCommand('insertText', false, text);
}

const INDENT = '    ';
let leaving = false;

source.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  const { key, shiftKey } = event;
  const line = source.value.slice(0, source.selectionStart).split('\n').at(-1);

  if (key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    if (!event.repeat) runHere();
  } else if (key === 'Enter') {
    event.preventDefault();
    const indent = line.match(/^ */)[0];
    type(`\n${indent}${/[{([]\s*$/.test(line) ? INDENT : ''}`);
  } else if (key === 'Tab' && !shiftKey && !leaving) {
    event.preventDefault();
    type(INDENT.slice(line.length % INDENT.length));
  } else if ((key === '}' || key === ')' || key === ']') && line.endsWith(INDENT) && !line.trim()) {
    event.preventDefault();
    if (source.selectionStart === source.selectionEnd) source.selectionStart -= INDENT.length;
    type(key);
  }
  // So the keyboard can still get past the editor.
  leaving = key === 'Escape';
});

// What was in the editor before the latest change.
let previous = source.value;

source.addEventListener('input', () => {
  updateHighlight();
  moveErrors(previous, source.value);
  previous = source.value;
  tryAfterPause();
});

// Runs the program because someone asked to, making sure the result can be
// seen, since it's under the editor on a small screen.
async function runHere() {
  await run('asked');
  result.scrollIntoView({ block: 'nearest' });
}

runButton.addEventListener('click', () => (current?.isShown ? stop() : runHere()));

// Whether programs run by themselves is remembered, if the browser allows it.
const AUTO_RUN_KEY = 'auto-run';
try {
  autoRun.checked = localStorage.getItem(AUTO_RUN_KEY) !== 'off';
} catch {}

autoRun.addEventListener('change', () => {
  try {
    localStorage.setItem(AUTO_RUN_KEY, autoRun.checked ? 'on' : 'off');
  } catch {}
  if (autoRun.checked && !current) run('auto');
});

const preload = () => loadCompiler().catch(() => {});
$('playground').addEventListener('pointerenter', preload, { once: true });
$('playground').addEventListener('focusin', preload, { once: true });

updateHighlight();
document.body.classList.add('highlighted');
