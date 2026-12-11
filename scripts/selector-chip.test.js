// The element menu shows the short selector as a chip and copies an escaped
// form, so a Tailwind class from the page passes the click-goal check.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const editorSrc = fs.readFileSync(path.join(__dirname, '../snippet/editor.js'), 'utf8');
assert.ok(editorSrc.includes("aria-label', copied ? 'Copied' : 'Copy selector'"));
assert.ok(editorSrc.includes('Copy this selector to use in a click goal'));
assert.ok(editorSrc.includes('navigator.clipboard'));
assert.ok(editorSrc.includes("execCommand('copy')"));
assert.ok(!editorSrc.includes('Pivitlab'));

const variantId = '11111111-1111-4111-8111-111111111111';

function memoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(index) { return Array.from(map.keys())[index] || null; },
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(key); },
  };
}

function harness(clipboard) {
  const ids = {};
  const listeners = [];
  const copied = [];
  function makeEl(tag) {
    const node = {
      tagName: String(tag || 'div').toUpperCase(),
      nodeType: 1,
      children: [],
      style: {},
      parentElement: null,
      textContent: '',
      value: '',
      className: '',
      attributes: {},
      setAttribute(name, value) {
        node.attributes[name] = String(value);
        if (name === 'id') node.id = String(value);
      },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(node.attributes, name) ? node.attributes[name] : null;
      },
      addEventListener(type, fn) {
        node.listeners = node.listeners || {};
        node.listeners[type] = node.listeners[type] || [];
        node.listeners[type].push(fn);
      },
      click() {
        (node.listeners && node.listeners.click || []).forEach((fn) => fn({
          target: node,
          preventDefault() {},
          stopPropagation() {},
        }));
      },
      focus() {},
      select() {},
      appendChild(child) {
        child.parentElement = node;
        node.children.push(child);
        return child;
      },
      remove() {
        if (node.id && ids[node.id] === node) delete ids[node.id];
        const list = this.parentElement && this.parentElement.children;
        if (!list) return;
        const index = list.indexOf(this);
        if (index >= 0) list.splice(index, 1);
        this.parentElement = null;
      },
      contains(other) {
        if (!other) return false;
        let current = other;
        while (current) {
          if (current === node) return true;
          current = current.parentElement;
        }
        return false;
      },
      querySelectorAll() { return []; },
      querySelector() { return null; },
    };
    let id = '';
    Object.defineProperty(node, 'id', {
      configurable: true,
      get() { return id; },
      set(value) {
        id = value || '';
        if (id) ids[id] = node;
      },
    });
    return node;
  }

  const head = makeEl('head');
  const body = makeEl('body');
  const link = makeEl('a');
  link.className = '2xl:flex md:px-8 w-1/2';
  link.textContent = 'Browse';
  body.appendChild(link);
  const documentElement = makeEl('html');
  const document = {
    readyState: 'complete',
    currentScript: {
      src: 'https://pivitlab.com/snippet/editor.js',
      getAttribute(name) {
        if (name === 'data-api') return 'https://pivitlab.com';
        if (name === 'data-variant-id') return variantId;
        if (name === 'data-token') return 'edit-token';
        return null;
      },
    },
    documentElement,
    head,
    body,
    createElement: makeEl,
    createTextNode(text) { return { nodeType: 3, textContent: String(text), children: [] }; },
    getElementById(id) { return ids[id] || null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    execCommand(command) {
      if (command !== 'copy') return false;
      const area = body.children[body.children.length - 1];
      copied.push(area && area.value);
      return true;
    },
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    removeEventListener(type, fn) {
      const index = listeners.findIndex((row) => row.type === type && row.fn === fn);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  function dispatchClick(target) {
    const event = {
      target,
      clientX: 40,
      clientY: 80,
      preventDefault() {},
      stopPropagation() {},
    };
    listeners.filter((row) => row.type === 'click').forEach((row) => row.fn(event));
  }

  const sandbox = {
    document,
    navigator: {
      clipboard: {
        writeText(text) {
          if (clipboard === 'reject') return Promise.reject(new Error('denied'));
          copied.push(String(text));
          return Promise.resolve();
        },
      },
    },
    window: {
      location: {
        href: `https://demo.pivitlab.com/?ab_edit=${variantId}&token=edit-token`,
        search: `?ab_edit=${variantId}&token=edit-token`,
        origin: 'https://demo.pivitlab.com',
        reload() {},
      },
      history: { state: null, pushState() {}, replaceState() {} },
      innerWidth: 1280,
      innerHeight: 800,
    },
    sessionStorage: memoryStorage(),
    localStorage: memoryStorage(),
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: variantId,
        experiment_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        experiment_name: 'Homepage',
        name: 'Offer',
        experiment_status: 'draft',
        experiment_status_label: 'Draft',
        edit_warning: '',
        changes: [],
        goals: [],
        goals_scope: 'shared',
      }),
    }),
    console,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Promise,
  };
  sandbox.window.document = document;
  sandbox.navigator = sandbox.navigator;
  return { sandbox, document, copied, link, dispatchClick };
}

function walk(node, visit) {
  if (!node) return;
  visit(node);
  (node.children || []).forEach((child) => walk(child, visit));
}

function findExact(root, label) {
  let found = null;
  walk(root, (node) => {
    if (node.textContent === label) found = node;
  });
  return found;
}

async function flush() {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

(async () => {
  const env = harness('ok');
  vm.runInNewContext(editorSrc, env.sandbox, { filename: 'editor.js' });
  await flush();
  const select = env.document.getElementById('pivit-pick-btn');
  assert.ok(select);
  select.click();
  env.dispatchClick(env.link);
  const chip = env.document.getElementById('pivit-selector-chip');
  const copyBtn = env.document.getElementById('pivit-copy-selector');
  assert.ok(chip);
  assert.ok(copyBtn);
  assert.strictEqual(copyBtn.getAttribute('aria-label'), 'Copy selector');
  assert.strictEqual(chip.title, 'Copy this selector to use in a click goal');
  const expected = 'a.\\32xl\\:flex.md\\:px-8';
  assert.strictEqual(chip.textContent, expected);
  chip.click();
  await flush();
  assert.deepStrictEqual(env.copied, [expected]);
  assert.strictEqual(copyBtn.textContent, 'Copied');
  assert.ok(findExact(env.document.body, 'Edit text'));
  await new Promise((resolve) => setTimeout(resolve, 1600));
  assert.strictEqual(copyBtn.getAttribute('aria-label'), 'Copy selector');
  assert.notStrictEqual(copyBtn.textContent, 'Copied');

  const denied = harness('reject');
  vm.runInNewContext(editorSrc, denied.sandbox, { filename: 'editor.js' });
  await flush();
  denied.document.getElementById('pivit-pick-btn').click();
  denied.dispatchClick(denied.link);
  denied.document.getElementById('pivit-copy-selector').click();
  await flush();
  assert.deepStrictEqual(denied.copied, [expected]);
  assert.strictEqual(denied.document.getElementById('pivit-copy-selector').textContent, 'Copied');

  console.log('selector-chip tests passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
