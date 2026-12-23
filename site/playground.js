// The editor, and running what's in it. Nothing else on the page needs this.

const $ = (id) => document.getElementById(id);
const source = $('source');
const highlight = $('highlight');
const marks = $('marks');
const runButton = $('run');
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
// saying that it's waiting.
let current;

// Why a program stopped early, by `Stop`'s codes in Atom's `src/wasm.rs`,
// along with the ways that don't have one.
const STOPS = {
  1: ['Stopped by `exit`', 'The program called `exit`, or something it used did, such as `unwrap` on an option that’s `none`.'],
  2: ['Too big for its type', 'Arithmetic gave a result that its type can’t hold, so the program stopped.'],
  3: ['Divided by zero', 'Dividing by zero has no answer, so the program stopped.'],
  4: ['Shifted too far', 'An integer can only be shifted by 0 up to one less than its width, so the program stopped.'],
  5: ['Out of memory', 'The program tried to use more than the 1 GB of memory it can have here.'],
  stack: ['Out of stack', 'Functions called each other too many times without returning. Check that any recursion ends.'],
  crash: ['The program crashed', 'It used memory that it hadn’t allocated.'],
};

async function run() {
  runButton.textContent = 'Stop';
  mark([]);
  const run = {};
  current = run;
  // Most programs finish before this would be read.
  run.timer = setTimeout(() => {
    show('', element('p', worker ? 'Running…' : 'Downloading the compiler…'));
  }, 150);

  try {
    const module = await loadCompiler();
    if (current !== run) return;
    worker ??= new Worker('worker.js');
    const finished = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = () => reject(new Error('the worker didn’t start'));
      worker.postMessage({ module, source: source.value });
    });
    finish();
    showResult(finished);
  } catch (error) {
    if (current !== run) return;
    worker = undefined;
    finish();
    showMessage('Couldn’t load the compiler', `Check your connection, then run it again. (${error.message})`);
  }
}

function finish() {
  clearTimeout(current.timer);
  current = undefined;
  runButton.textContent = 'Run';
}

// Stops the program that's running, which only ending its worker can do, so
// nothing more is heard from it.
function stop() {
  worker?.terminate();
  worker = undefined;
  finish();
  showMessage('Stopped', 'You stopped the program before it finished.');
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

function showResult({ value, compileTime, runTime, stop, errors, compilerError }) {
  if (errors) {
    showErrors(errors);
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

function showErrors(errors) {
  const list = document.createElement('ol');
  for (const { file, span, message } of errors) {
    const item = document.createElement('li');
    if (span) {
      const before = source.value.slice(0, span[0]).split('\n');
      const place = document.createElement('button');
      place.type = 'button';
      place.textContent = `Line ${before.length}, column ${before.at(-1).length + 1}`;
      place.onclick = () => {
        source.focus();
        source.setSelectionRange(...span);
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
  mark(errors.flatMap(({ span }) => (span ? [span] : [])));
}

// Underlines the parts of the source at `spans`.
function mark(spans) {
  const text = source.value;
  const pieces = [];
  let end = 0;
  for (const [from, to] of spans.sort((a, b) => a[0] - b[0])) {
    // Errors can overlap, and one of nothing, such as at the end, still needs
    // something to underline.
    const start = Math.max(from, end);
    const marked = document.createElement('mark');
    marked.textContent = text.slice(start, to) || (from < end ? '' : ' ');
    pieces.push(text.slice(end, start), marked);
    end = Math.max(end, to);
  }
  marks.replaceChildren(...pieces);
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
    if (!current) runHere();
  } else if (key === 'Enter') {
    event.preventDefault();
    const indent = line.match(/^ */)[0];
    type(`\n${indent}${/[{(]\s*$/.test(line) ? INDENT : ''}`);
  } else if (key === 'Tab' && !shiftKey && !leaving) {
    event.preventDefault();
    type(INDENT.slice(line.length % INDENT.length));
  } else if ((key === '}' || key === ')') && line.endsWith(INDENT) && !line.trim()) {
    event.preventDefault();
    if (source.selectionStart === source.selectionEnd) source.selectionStart -= INDENT.length;
    type(key);
  }
  // So the keyboard can still get past the editor.
  leaving = key === 'Escape';
});

source.addEventListener('input', () => {
  updateHighlight();
  mark([]);
});

// Runs the program from the editor, making sure the result can be seen, since
// it's under the editor on a small screen.
async function runHere() {
  await run();
  result.scrollIntoView({ block: 'nearest' });
}

runButton.addEventListener('click', () => (current ? stop() : runHere()));

const preload = () => loadCompiler().catch(() => {});
$('playground').addEventListener('pointerenter', preload, { once: true });
$('playground').addEventListener('focusin', preload, { once: true });

for (const button of document.querySelectorAll('.try')) {
  button.addEventListener('pointerenter', preload, { once: true });
  button.addEventListener('click', () => {
    if (current) stop();
    source.value = $(button.dataset.program).textContent;
    updateHighlight();
    document.querySelector('.scroll').scrollTo(0, 0);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('playground').scrollIntoView({ behavior: still ? 'auto' : 'smooth' });
    run();
  });
}

updateHighlight();
document.body.classList.add('highlighted');
