import GLib from 'gi://GLib';
import System from 'system';

const beforeAllFns = [];
const afterAllFns = [];
const specs = [];
const suiteStack = [];

function formatValue(value) {
  if (typeof value === 'string') {
    return `"${value}"`;
  }

  return JSON.stringify(value);
}

function deepEqual(left, right) {
  if (Object.is(left, right)) {
    return true;
  }

  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return false;
  }

  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every((key) => rightKeys.includes(key) && deepEqual(left[key], right[key]));
}

function makeMatchers(actual, invert = false) {
  function assert(pass, message) {
    if (invert ? pass : !pass) {
      throw new Error(message);
    }
  }

  return {
    get not() {
      return makeMatchers(actual, !invert);
    },
    toBe(expected) {
      assert(
        Object.is(actual, expected),
        `Expected ${formatValue(actual)} ${invert ? 'not ' : ''}to be ${formatValue(expected)}`,
      );
    },
    toEqual(expected) {
      assert(
        deepEqual(actual, expected),
        `Expected ${formatValue(actual)} ${invert ? 'not ' : ''}to equal ${formatValue(expected)}`,
      );
    },
  };
}

globalThis.beforeAll = (fn) => beforeAllFns.push(fn);
globalThis.afterAll = (fn) => afterAllFns.push(fn);
globalThis.describe = (name, fn) => {
  suiteStack.push(name);
  try {
    fn();
  } finally {
    suiteStack.pop();
  }
};
globalThis.it = (name, fn) => {
  specs.push({
    name: [...suiteStack, name].join(' '),
    fn,
  });
};
globalThis.expect = (actual) => makeMatchers(actual);

for (const file of ARGV) {
  await import(`file://${GLib.build_filenamev([GLib.get_current_dir(), file])}`);
}

let failures = 0;

async function runFunction(fn, name) {
  try {
    await fn();
  } catch (error) {
    failures += 1;
    printerr(`FAILED: ${name}`);
    printerr(error instanceof Error ? (error.stack ?? error.message) : String(error));
  }
}

for (const fn of beforeAllFns) {
  await runFunction(fn, 'beforeAll');
}

for (const spec of specs) {
  await runFunction(spec.fn, spec.name);
}

for (const fn of afterAllFns) {
  await runFunction(fn, 'afterAll');
}

print(`${specs.length} specs, ${failures} failures`);
System.exit(failures === 0 ? 0 : 1);
