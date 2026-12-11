// Counts how many elements a click-goal selector matches in the HTML of the
// preview page. The page is the same address preview and the editor open.
// A miss does not block saving: a button can appear later, after the first
// HTML, the way a late click goal already does.

const dns = require('dns').promises;
const { normaliseHost } = require('./host-scope');

const MAX_HTML = 1500000;
const MAX_SELECTOR = 500;
const FETCH_MS = 8000;
const MAX_HOPS = 4;

const NEEDS_PAGE = 'Add the page address on the preview step to check this selector against the page.';
const NOT_YOUR_SITE = 'That page is not on a domain this agency can test, so the selector was not checked. You can still save the goal.';
const NOT_LOADED = "We couldn't load that page, so the selector was not checked. You can still save the goal. The element may appear later.";
const NOT_VALID = "That isn't a valid CSS selector. You can still save the goal.";
const NOT_SUPPORTED = 'This selector is too complex to check here. You can still save the goal.';
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function hint(message) {
  return { loaded: false, valid: true, supported: true, count: null, tone: 'hint', message };
}

function isPrivateAddress(host) {
  const value = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!value) return true;
  if (value === 'localhost' || value.endsWith('.localhost') || value.endsWith('.local') || value.endsWith('.internal')) return true;
  if (value === '::1' || value === '0.0.0.0') return true;
  if (value.includes(':')) {
    const head = value.split(':')[0];
    if (head === '' || head === '0' || head.startsWith('fe80') || head.startsWith('fc') || head.startsWith('fd')) return true;
    return false;
  }
  const parts = value.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const a = parts[0];
  const b = parts[1];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function allowedHostSet(allowedHosts) {
  const set = new Set();
  (Array.isArray(allowedHosts) ? allowedHosts : []).forEach((entry) => {
    const host = normaliseHost(entry);
    if (host) set.add(host);
  });
  return set;
}

function describePage(pageUrl, allowedHosts) {
  const raw = String(pageUrl == null ? '' : pageUrl).trim();
  if (!raw) return { ok: false, message: NEEDS_PAGE };
  let url;
  try {
    url = new URL(raw);
  } catch (err) {
    return { ok: false, message: NEEDS_PAGE };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, message: NEEDS_PAGE };
  if (url.username || url.password) return { ok: false, message: NOT_YOUR_SITE };
  const host = normaliseHost(url.hostname);
  if (!host || isPrivateAddress(host) || isPrivateAddress(url.hostname)) {
    return { ok: false, message: NOT_YOUR_SITE };
  }
  if (!allowedHostSet(allowedHosts).has(host)) return { ok: false, message: NOT_YOUR_SITE };
  return { ok: true, url: url.toString(), host, lookupHost: url.hostname.replace(/\.$/, '') };
}

function describeSelectorCount(result) {
  const source = result || {};
  if (source.loaded !== true) {
    return hint(source.message || NOT_LOADED);
  }
  if (source.valid === false) {
    return {
      loaded: true, valid: false, supported: true, count: 0, tone: 'warn', message: NOT_VALID,
    };
  }
  if (source.supported === false) {
    return {
      loaded: true, valid: true, supported: false, count: null, tone: 'hint', message: NOT_SUPPORTED,
    };
  }
  const count = Number(source.count) || 0;
  const summary = source.summary || { interactive: count, heading: 0, textish: 0, tags: [] };
  if (count <= 0) {
    return zeroMatch(source.selector);
  }
  if (summary.interactive === 0) {
    return poorClickFit(count, summary);
  }
  if (summary.interactive < count) {
    return {
      loaded: true,
      valid: true,
      supported: true,
      count,
      tone: 'warn',
      kind: 'fit',
      message: "Some of these aren't buttons or links. A click on the others still counts. Narrow the selector if you can.",
    };
  }
  const fragile = fragileMatch(count, source.selector);
  if (fragile) return fragile;
  if (count === 1) {
    return {
      loaded: true,
      valid: true,
      supported: true,
      count: 1,
      tone: 'ok',
      kind: 'ok',
      message: `This selector matches 1 element on the page.${shorterSelectorHint(source.selector)}`,
    };
  }
  return {
    loaded: true,
    valid: true,
    supported: true,
    count,
    tone: 'note',
    kind: 'many',
    message: `This selector matches ${count} elements on the page. A click on any of them counts.${shorterSelectorHint(source.selector)}`,
  };
}

// A copied DevTools selector can hide a pseudo inside an escaped class
// such as md\:first-child. Drop the escapes before looking for :nth-*.
function selectorTextForHints(selector) {
  return String(selector || '').replace(/\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[\s\S])/g, '');
}

function countUnescaped(selector, ch) {
  const text = String(selector || '');
  let n = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text[i] === ch) n += 1;
  }
  return n;
}

function selectorLooksPositional(selector) {
  const text = selectorTextForHints(selector);
  return /:(?:nth-child|nth-of-type|nth-last-child|nth-last-of-type|first-child|last-child|first-of-type|last-of-type|only-child|only-of-type)\b/.test(text);
}

function selectorLooksGenerated(selector) {
  return /(?:^|[\s>+~.#])(?:css-|sc-)[A-Za-z0-9_-]+/.test(selector || '');
}

function zeroMatch(selector) {
  const base = {
    loaded: true, valid: true, supported: true, count: 0, kind: 'wrong', tone: 'warn',
  };
  const text = String(selector || '');
  const deep = countUnescaped(text, '>') >= 4;
  if (selectorLooksPositional(text) || deep) {
    return {
      ...base,
      message: 'This selector matches nothing, and it follows a position on the page. It is probably wrong. Pick the element again.',
    };
  }
  if (selectorLooksGenerated(text)) {
    return {
      ...base,
      message: 'This selector matches nothing, and it uses a class the site generates. It is probably wrong. Pick the element again.',
    };
  }
  return {
    ...base,
    tone: 'later',
    kind: 'later',
    message: "This element isn't on the page yet. It may appear on a later step, or after the page draws itself. You can still save the goal. Open preview to check.",
  };
}

const TEXTISH_TAGS = new Set(['p', 'span', 'em', 'strong', 'small', 'li', 'blockquote', 'figcaption', 'td', 'th']);
const INTERACTIVE_TAGS = new Set(['a', 'button', 'select', 'textarea', 'summary', 'label']);
const INTERACTIVE_ROLES = new Set(['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch', 'option']);

function fragileMatch(count, selector) {
  const text = String(selector || '');
  const deep = countUnescaped(text, '>') >= 4;
  const base = {
    loaded: true, valid: true, supported: true, count, tone: 'warn',
  };
  if (selectorLooksPositional(text) || deep) {
    const lead = count === 1 ? 'This matches 1 element' : `This matches ${count} elements`;
    const extra = count > 1 ? ' A click on any of them counts.' : '';
    return {
      ...base,
      kind: 'positional',
      message: `${lead}, but it follows a position on the page, so a layout change can break it.${extra} Pick the element again if you can.`,
    };
  }
  if (selectorLooksGenerated(text)) {
    return {
      ...base,
      kind: 'generated',
      message: count === 1
        ? 'This matches 1 element, but it uses a class the site generates, so it may stop matching. Pick the element again if you can.'
        : `This matches ${count} elements, but it uses a class the site generates, so it may stop matching. A click on any of them counts.`,
    };
  }
  return null;
}

function poorClickFit(count, summary) {
  const tags = summary.tags || [];
  const heading = summary.heading === count || (tags.length === 1 && /^h[1-6]$/.test(tags[0]));
  const text = summary.textish === count && tags.every((tag) => TEXTISH_TAGS.has(tag));
  let message = "This isn't a button or a link. A click on it may never be counted. Pick the thing people click.";
  if (heading) {
    message = "This matches a heading. People don't usually click headings, so this goal may never be reached. Pick a button or a link.";
  } else if (text) {
    message = "This matches text, not a button or a link. Pick the thing people click.";
  } else if (tags.length === 1 && tags[0] === 'img') {
    message = 'This matches an image. If people click it, pick the link or button around it.';
  }
  return {
    loaded: true,
    valid: true,
    supported: true,
    count,
    tone: 'warn',
    kind: heading ? 'heading' : (text ? 'text' : 'fit'),
    message,
  };
}

function skipSpace(text, i) {
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

function isHexDigit(ch) {
  return /[0-9a-fA-F]/.test(ch || '');
}

function isCssWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function isIdentChar(ch) {
  return /[a-zA-Z0-9_-]/.test(ch || '');
}

// CSS Syntax: a backslash and 1–6 hex digits, with one optional whitespace
// afterwards, or a backslash and the next character. A trailing newline is
// not an escape. The character is what we compare with an id or a class.
function readEscape(text, i) {
  if (text[i] !== '\\') return null;
  const next = text[i + 1];
  if (next == null || next === '\n' || next === '\r' || next === '\f') return null;
  if (isHexDigit(next)) {
    let j = i + 1;
    let hex = '';
    while (j < text.length && hex.length < 6 && isHexDigit(text[j])) {
      hex += text[j];
      j += 1;
    }
    if (j < text.length && isCssWhitespace(text[j])) j += 1;
    const code = parseInt(hex, 16);
    const ch = (!code || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF))
      ? '\uFFFD'
      : String.fromCodePoint(code);
    return { ch, i: j };
  }
  return { ch: next, i: i + 2 };
}

function readIdent(text, i) {
  const start = i;
  let ident = '';
  while (i < text.length) {
    if (text[i] === '\\') {
      const esc = readEscape(text, i);
      if (!esc) return null;
      ident += esc.ch;
      i = esc.i;
      continue;
    }
    if (!isIdentChar(text[i])) break;
    ident += text[i];
    i += 1;
  }
  if (i === start || ident === '') return null;
  return { ident, i };
}

function readCssString(text, i) {
  const quote = text[i];
  if (quote !== '"' && quote !== "'") return null;
  let value = '';
  i += 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === quote) return { value, i: i + 1 };
    if (ch === '\n' || ch === '\r' || ch === '\f') return null;
    if (ch === '\\') {
      const next = text[i + 1];
      if (next == null) return null;
      if (next === '\n' || next === '\f') {
        i += 2;
        continue;
      }
      if (next === '\r') {
        i += 2;
        if (text[i] === '\n') i += 1;
        continue;
      }
      const esc = readEscape(text, i);
      if (!esc) return null;
      value += esc.ch;
      i = esc.i;
      continue;
    }
    value += ch;
    i += 1;
  }
  return null;
}

function readUnquotedValue(text, i) {
  let value = '';
  while (i < text.length && text[i] !== ']' && !/\s/.test(text[i])) {
    if (text[i] === '\\') {
      const esc = readEscape(text, i);
      if (!esc) return null;
      value += esc.ch;
      i = esc.i;
      continue;
    }
    value += text[i];
    i += 1;
  }
  return { value, i };
}

function readAttr(text, i) {
  if (text[i] !== '[') return { ok: false, valid: false };
  i = skipSpace(text, i + 1);
  const name = readIdent(text, i);
  if (!name) return { ok: false, valid: false };
  i = skipSpace(text, name.i);
  if (i < text.length && '*~^$|'.includes(text[i])) {
    return { ok: false, valid: true, supported: false };
  }
  let op = '';
  let value = '';
  if (text[i] === '=') {
    op = '=';
    i = skipSpace(text, i + 1);
    if (text[i] === '"' || text[i] === "'") {
      const str = readCssString(text, i);
      if (!str) return { ok: false, valid: false };
      value = str.value;
      i = str.i;
    } else {
      const raw = readUnquotedValue(text, i);
      if (!raw) return { ok: false, valid: false };
      value = raw.value;
      i = raw.i;
    }
    i = skipSpace(text, i);
  }
  if (text[i] !== ']') return { ok: false, valid: false };
  return {
    ok: true,
    i: i + 1,
    attr: { name: name.ident.toLowerCase(), op, value },
  };
}

function readCompound(text, i) {
  const compound = { tag: '', anyTag: false, id: '', classes: [], attrs: [], nth: null };
  let saw = false;
  while (i < text.length && !/\s/.test(text[i]) && text[i] !== '>' && text[i] !== ',') {
    saw = true;
    const ch = text[i];
    if (ch === '#') {
      const id = readIdent(text, i + 1);
      if (!id) return { ok: false, valid: false };
      compound.id = id.ident;
      i = id.i;
    } else if (ch === '.') {
      const cls = readIdent(text, i + 1);
      if (!cls) return { ok: false, valid: false };
      compound.classes.push(cls.ident);
      i = cls.i;
    } else if (ch === '[') {
      const attr = readAttr(text, i);
      if (!attr.ok) return attr;
      compound.attrs.push(attr.attr);
      i = attr.i;
    } else if (ch === ':') {
      if (text.startsWith(':nth-of-type(', i)) {
        const rest = text.slice(i + ':nth-of-type('.length);
        const matched = rest.match(/^(\d+)\)/);
        if (!matched || Number(matched[1]) < 1) return { ok: false, valid: true, supported: false };
        compound.nth = Number(matched[1]);
        i += ':nth-of-type('.length + matched[0].length;
      } else {
        return { ok: false, valid: true, supported: false };
      }
    } else if (ch === '*') {
      compound.anyTag = true;
      compound.tag = '';
      i += 1;
    } else if (ch === '\\' || /[a-zA-Z]/.test(ch)) {
      const tag = readIdent(text, i);
      if (!tag) return { ok: false, valid: false };
      compound.anyTag = false;
      compound.tag = tag.ident.toLowerCase();
      i = tag.i;
    } else {
      return { ok: false, valid: false };
    }
  }
  if (!saw) return { ok: false, valid: false };
  return { ok: true, valid: true, supported: true, i, compound };
}

function parseAlternative(text) {
  const source = String(text || '');
  const parts = [];
  let i = skipSpace(source, 0);
  let combinator = '';
  if (!source.trim()) return { ok: false, valid: false };
  while (i < source.length) {
    if (source[i] === '>') {
      if (parts.length === 0) return { ok: false, valid: false };
      combinator = '>';
      i = skipSpace(source, i + 1);
      if (i >= source.length) return { ok: false, valid: false };
    }
    const compound = readCompound(source, i);
    if (!compound.ok) return compound;
    parts.push({ combinator, compound: compound.compound });
    combinator = ' ';
    i = skipSpace(source, compound.i);
  }
  if (!parts.length) return { ok: false, valid: false };
  return { ok: true, valid: true, supported: true, parts };
}

const SHORTER_SELECTOR = ' A shorter selector, such as an id or a stable class on the element, survives page changes better.';
const UTILITY_CLASS = /^(?:!?-?)(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|w|h|min-w|min-h|max-w|max-h|gap|space-x|space-y|text|bg|font|leading|tracking|rounded|shadow|border|z|top|right|bottom|left|inset|order|col|row|basis|grow|shrink|justify|items|content|self|overflow|object|flex|grid)-/;

function classLooksTailwind(name) {
  return /[:/\[\]%#!]/.test(name) || /\d\.\d/.test(name);
}

// Only when the check itself is clear. A long chain, or Tailwind utilities,
// gets one extra sentence. It does not replace a warning.
function selectorNeedsShorterHint(selector) {
  const alternatives = splitCommas(String(selector || '').trim());
  if (!alternatives) return false;
  let combinators = 0;
  let tailwind = false;
  let utilities = 0;
  for (let a = 0; a < alternatives.length; a += 1) {
    const one = parseAlternative(alternatives[a]);
    if (!one.ok) return false;
    combinators = Math.max(combinators, one.parts.length - 1);
    one.parts.forEach((part) => {
      (part.compound.classes || []).forEach((name) => {
        if (classLooksTailwind(name)) tailwind = true;
        if (UTILITY_CLASS.test(name)) utilities += 1;
      });
    });
  }
  return combinators > 6 || tailwind || utilities >= 3;
}

function shorterSelectorHint(selector) {
  return selectorNeedsShorterHint(selector) ? SHORTER_SELECTOR : '';
}

function splitCommas(text) {
  const parts = [];
  let start = 0;
  let square = 0;
  let round = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '[') square += 1;
    else if (ch === ']' && square) square -= 1;
    else if (ch === '(') round += 1;
    else if (ch === ')' && round) round -= 1;
    else if (ch === ',' && !square && !round) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  if (parts.some((part) => !part.trim())) return null;
  return parts;
}

function attrMap(raw) {
  const attrs = {};
  const re = /([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let match = re.exec(raw);
  while (match) {
    const name = match[1].toLowerCase();
    if (name !== '/') {
      const value = match[2] != null ? match[2] : (match[3] != null ? match[3] : (match[4] != null ? match[4] : ''));
      attrs[name] = value;
    }
    match = re.exec(raw);
  }
  return attrs;
}

function parseHtml(html) {
  const source = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const root = { tag: '#document', id: '', classes: [], attrs: {}, children: [], parent: null };
  const stack = [root];
  const re = /<\/?([a-zA-Z][\w:-]*)\b([^>]*)>/g;
  let match = re.exec(source);
  while (match) {
    const raw = match[0];
    const tag = match[1].toLowerCase();
    if (raw.startsWith('</')) {
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
    } else {
      const attrs = attrMap(match[2] || '');
      const el = {
        tag,
        id: attrs.id || '',
        classes: String(attrs.class || '').split(/\s+/).filter(Boolean),
        attrs,
        children: [],
        parent: stack[stack.length - 1],
      };
      stack[stack.length - 1].children.push(el);
      const selfClose = /\/\s*$/.test(match[2] || '') || VOID_TAGS.has(tag);
      if (!selfClose) stack.push(el);
    }
    match = re.exec(source);
  }
  return root;
}

function isInteractiveElement(el) {
  if (!el) return false;
  if (el.tag === 'input') {
    const type = String((el.attrs && el.attrs.type) || 'text').toLowerCase();
    return type !== 'hidden';
  }
  if (INTERACTIVE_TAGS.has(el.tag)) return true;
  const role = String((el.attrs && el.attrs.role) || '').toLowerCase();
  if (INTERACTIVE_ROLES.has(role)) return true;
  if (el.attrs && (el.attrs.onclick || String(el.attrs.contenteditable || '').toLowerCase() === 'true')) return true;
  return false;
}

function summariseMatches(elements) {
  const tags = [];
  let interactive = 0;
  let heading = 0;
  let textish = 0;
  elements.forEach((el) => {
    if (tags.length < 4 && tags.indexOf(el.tag) === -1) tags.push(el.tag);
    if (isInteractiveElement(el)) interactive += 1;
    else if (/^h[1-6]$/.test(el.tag)) heading += 1;
    else if (TEXTISH_TAGS.has(el.tag)) textish += 1;
  });
  return { tags, interactive, heading, textish };
}

function compoundMatches(el, compound) {
  if (!el || el.tag === '#document') return false;
  if (!compound.anyTag && compound.tag && el.tag !== compound.tag) return false;
  if (compound.id && el.id !== compound.id) return false;
  for (let i = 0; i < compound.classes.length; i += 1) {
    if (el.classes.indexOf(compound.classes[i]) === -1) return false;
  }
  for (let i = 0; i < compound.attrs.length; i += 1) {
    const attr = compound.attrs[i];
    if (!Object.prototype.hasOwnProperty.call(el.attrs, attr.name)) return false;
    if (attr.op === '=' && el.attrs[attr.name] !== attr.value) return false;
  }
  if (compound.nth != null) {
    const siblings = (el.parent ? el.parent.children : []).filter((child) => child.tag === el.tag);
    if (siblings.indexOf(el) + 1 !== compound.nth) return false;
  }
  return true;
}

function walk(node, visit) {
  (node.children || []).forEach((child) => {
    visit(child);
    walk(child, visit);
  });
}

function queryParts(root, parts) {
  let current = [root];
  parts.forEach((part) => {
    const next = [];
    current.forEach((node) => {
      if (part.combinator === '>') {
        (node.children || []).forEach((child) => {
          if (compoundMatches(child, part.compound)) next.push(child);
        });
        return;
      }
      walk(node, (el) => {
        if (compoundMatches(el, part.compound)) next.push(el);
      });
    });
    current = next;
  });
  return current;
}

function countSelectorMatches(html, selector) {
  const text = String(selector || '').trim();
  if (!text || text.length > MAX_SELECTOR) {
    return { loaded: true, valid: false, supported: true, count: 0 };
  }
  const alternatives = splitCommas(text);
  if (!alternatives) return { loaded: true, valid: false, supported: true, count: 0 };
  const parsed = [];
  for (let i = 0; i < alternatives.length; i += 1) {
    const one = parseAlternative(alternatives[i]);
    if (!one.ok) {
      return {
        loaded: true,
        valid: one.valid !== false,
        supported: one.supported !== false,
        count: 0,
      };
    }
    parsed.push(one.parts);
  }
  const root = parseHtml(html);
  const found = new Set();
  parsed.forEach((parts) => {
    queryParts(root, parts).forEach((el) => found.add(el));
  });
  const matches = Array.from(found);
  return {
    loaded: true,
    valid: true,
    supported: true,
    count: matches.length,
    selector: text,
    summary: summariseMatches(matches),
  };
}

async function defaultLookup(hostname) {
  return dns.lookup(hostname, { all: true, verbatim: true });
}

async function readLimited(res) {
  if (!res || !res.body || typeof res.body.getReader !== 'function') {
    const text = typeof res.text === 'function' ? await res.text() : '';
    if (text.length > MAX_HTML) return null;
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    total += step.value.byteLength;
    if (total > MAX_HTML) {
      if (typeof reader.cancel === 'function') await reader.cancel();
      return null;
    }
    chunks.push(step.value);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  chunks.forEach((chunk) => {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  });
  return new TextDecoder('utf-8').decode(all);
}

function headerValue(res, name) {
  if (!res || !res.headers) return '';
  if (typeof res.headers.get === 'function') return res.headers.get(name) || '';
  const value = res.headers[name] || res.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] || '' : (value || '');
}

async function fetchHtml(pageUrl, allowedHosts, fetchImpl) {
  let current = pageUrl;
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const res = await fetchImpl(current, {
      redirect: 'manual',
      headers: { Accept: 'text/html', 'User-Agent': 'pivitlab-selector-check' },
      signal: AbortSignal.timeout(FETCH_MS),
    });
    const status = Number(res && res.status) || 0;
    if (status >= 300 && status < 400) {
      const location = headerValue(res, 'location');
      if (!location) return { ok: false };
      let next = '';
      try { next = new URL(location, current).toString(); } catch (err) { return { ok: false }; }
      const gate = describePage(next, allowedHosts);
      if (!gate.ok) return { ok: false, blocked: true };
      current = gate.url;
      continue;
    }
    if (status < 200 || status >= 300) return { ok: false };
    const type = headerValue(res, 'content-type').toLowerCase();
    if (type && !type.includes('text/html') && !type.includes('application/xhtml')) return { ok: false };
    const html = await readLimited(res);
    if (html == null) return { ok: false };
    return { ok: true, html };
  }
  return { ok: false };
}

async function checkClickSelector({ pageUrl, selector, allowedHosts, fetchImpl, lookupImpl } = {}) {
  const gate = describePage(pageUrl, allowedHosts);
  if (!gate.ok) return hint(gate.message);
  const lookup = lookupImpl || defaultLookup;
  try {
    const records = await lookup(gate.lookupHost || gate.host);
    const list = Array.isArray(records) ? records : [records];
    if (!list.length || list.some((row) => !row || isPrivateAddress(row.address))) {
      return hint(NOT_YOUR_SITE);
    }
  } catch (err) {
    return hint(NOT_LOADED);
  }
  try {
    const loaded = await fetchHtml(gate.url, allowedHosts, fetchImpl || fetch);
    if (!loaded.ok) return hint(loaded.blocked ? NOT_YOUR_SITE : NOT_LOADED);
    return describeSelectorCount(countSelectorMatches(loaded.html, selector));
  } catch (err) {
    return hint(NOT_LOADED);
  }
}

module.exports = {
  NEEDS_PAGE,
  NOT_LOADED,
  NOT_VALID,
  isPrivateAddress,
  countSelectorMatches,
  describeSelectorCount,
  checkClickSelector,
};
