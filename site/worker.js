// Compiles and runs programs away from the page, so one that never finishes
// can't freeze it. `compiler/src/lib.rs` says how the compiler is called.

// The compiler, once it's been used, which is kept for the next program.
let compiler;

// The errors that the compiler wrote, which are fields separated by null
// characters.
function readErrors(text) {
  const fields = text.split('\0');
  const errors = [];
  for (let i = 0; i < fields.length; i += 4) {
    const [file, start, end, message] = fields.slice(i, i + 4);
    errors.push({ file, message, span: start && [Number(start), Number(end)] });
  }
  return errors;
}

// The module that `source` compiles to, or the errors in it.
function compile(source) {
  const { memory, ...calls } = compiler.exports;
  // Any call can grow the memory, which replaces its buffer, so the buffer is
  // only read after the call.
  const bytes = new TextEncoder().encode(source);
  const input = calls.source(bytes.length);
  new Uint8Array(memory.buffer).set(bytes, input);
  const length = calls.compile();
  const output = new Uint8Array(memory.buffer, calls.output(), Math.abs(length));
  return length < 0
    ? { errors: readErrors(new TextDecoder().decode(output)) }
    : { program: output.slice() };
}

function run(program) {
  const { main, stop } = new WebAssembly.Instance(new WebAssembly.Module(program)).exports;
  const start = performance.now();
  try {
    const value = String(main());
    return { value, runTime: performance.now() - start };
  } catch (error) {
    // A trap without a reason is from running out of stack, or from reading
    // memory that isn't there.
    const reason = stop.value || (error instanceof WebAssembly.RuntimeError ? 'crash' : 'stack');
    return { stop: reason };
  }
}

onmessage = ({ data: { module, source, onlyCheck } }) => {
  let result;
  try {
    compiler ??= new WebAssembly.Instance(module);
    const start = performance.now();
    const { errors, program } = compile(source);
    const compileTime = performance.now() - start;
    if (errors) result = { errors };
    else result = onlyCheck ? {} : { compileTime, ...run(program) };
  } catch (error) {
    // The compiler can't be used again after it crashes.
    compiler = undefined;
    result = { compilerError: String(error) };
  }
  postMessage(result);
};
