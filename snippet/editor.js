/**
 * Pivit visual editor — v0.5 (similar-element selector, custom CSS, HTML/CSS/JS)
 * Add above/below, Set as goal, When this appears, plus Changes and Goals lists)
 *
 * Loaded by ab.js only when it sees ?ab_edit=<variant_id>&token=<token> in the
 * URL — never downloaded by a real visitor. Runs entirely on the client's own
 * domain (same-origin DOM access), authenticates back to the Pivit API with a
 * scoped, short-lived token instead of a session cookie (see src/edit-token.js
 * for why: normal session cookies are deliberately never sent cross-site).
 *
 * "Edit text" writes a text change for the selected element. It replaces the
 * words and leaves icons and other parts inside the element as they are.
 * It does not ask for HTML. "Delete element" hides the
 * element on this variant after a confirm. It is stored as a delete change.
 * Undo in the changes list puts the element back during this editing
 * session, because the node stays in the page. "Edit element" still opens a panel
 * with HTML / CSS / JS tabs. Each part becomes its own entry in the Changes
 * list ('replace', 'stylesheet', 'js'), so it can be edited or removed
 * independently later. If the HTML tab only changes the text of the same
 * element, that part is saved as a text change instead of a replace. The
 * selector prefers an id, a data attribute, a name, a unique class combination
 * or a semantic attribute, and uses a short positional path only when nothing
 * else matches this element alone.
 * "Whole page" does not need an element.
 * Its CSS and JavaScript are stored as page_css and page_js. "Insert banner"
 * does not need an element either. It stores one banner change: text, an
 * optional countdown, colours, top or bottom, sticky, and an optional link.
 * Element HTML, CSS and JS are left as they are.
 *
 * Editing or removing an EXISTING change used to reload the page and replay
 * the updated change list from a clean DOM, rather than trying to reverse an
 * arbitrary DOM mutation in place (which isn't reliably possible — there's no
 * generic "undo" for an innerHTML overwrite or a node removal). On a
 * single-page app that reload goes back to the first step, so the editor
 * offers "Apply without reloading", which runs the change list again on the
 * current screen. Reloading is still there, and it says that a reload goes
 * back to the first step. The working change list survives a reload via
 * sessionStorage, keyed by experiment id and variant id, so unsaved edits
 * aren't lost and aren't reused for a different test. The same buffer is
 * also kept in localStorage, so a failed save is still there after the tab
 * closes. Undo and redo cover the editing session. Reset puts the variant
 * back to the last successful save.
 *
 * Browse lets clicks through to the site. Select picks an element. The line
 * under the switch says which one is on. pushState and replaceState keep
 * ab_edit and token on the address so the editor survives a route change.
 */
(function () {
  const scriptTag = document.currentScript || document.querySelector('script[src*="/snippet/editor.js"]');
  const API_BASE = (scriptTag && scriptTag.getAttribute('data-api')) || '';

  // The last ab_edit / token wins. A leftover pair earlier in the URL belongs
  // to the previous test. The script tag is only a fallback.
  function lastQuery(name) {
    const values = new URLSearchParams(window.location.search).getAll(name).filter((value) => value);
    return values.length ? values[values.length - 1] : null;
  }
  const VARIANT_ID = lastQuery('ab_edit') || (scriptTag && scriptTag.getAttribute('data-variant-id'));
  const TOKEN = lastQuery('token') || (scriptTag && scriptTag.getAttribute('data-token'));

  // The visitor snippet wraps history before it awaits anything. This is the
  // same wrap for a page where that did not run, and it puts ab_edit and token
  // back if a route change has already dropped them.
  function installEditHistory() {
    if (!VARIANT_ID || !TOKEN || !window.history) return;
    if (window.PivitRuntime && typeof window.PivitRuntime.bindEditHistory === 'function') {
      window.PivitRuntime.bindEditHistory(window, VARIANT_ID, TOKEN);
    } else if (!window.__pivitEditHistory) {
      function withParams(nextUrl) {
        if (nextUrl == null) return nextUrl;
        let target;
        try {
          const raw = typeof nextUrl === 'object' && nextUrl && typeof nextUrl.href === 'string' ? nextUrl.href : String(nextUrl);
          target = new URL(raw, window.location.href);
        } catch (err) { return nextUrl; }
        if (target.origin !== window.location.origin) return nextUrl;
        target.searchParams.set('ab_edit', VARIANT_ID);
        target.searchParams.set('token', TOKEN);
        return target.pathname + target.search + target.hash;
      }
      ['pushState', 'replaceState'].forEach((name) => {
        const original = window.history[name];
        if (typeof original !== 'function' || original.__pivitEditHistory) return;
        function wrapped(state, title, url) {
          if (arguments.length < 3 || url == null) return original.call(window.history, state, title);
          return original.call(window.history, state, title, withParams(url));
        }
        wrapped.__pivitEditHistory = true;
        try { window.history[name] = wrapped; }
        catch (err) { /* the browser's own history stays as it was */ }
      });
      try { window.__pivitEditHistory = { variantId: VARIANT_ID, token: TOKEN }; }
      catch (err) { /* the wrappers are still in place */ }
    }
    try {
      const current = new URL(window.location.href);
      if (current.searchParams.get('ab_edit') === VARIANT_ID && current.searchParams.get('token') === TOKEN) return;
      const next = window.PivitRuntime && typeof window.PivitRuntime.urlWithEditParams === 'function'
        ? window.PivitRuntime.urlWithEditParams(window.location.href, window.location.href, VARIANT_ID, TOKEN)
        : null;
      if (next && typeof window.history.replaceState === 'function') {
        window.history.replaceState(window.history.state, '', next);
      }
    } catch (err) { /* the address stays as the site left it */ }
  }
  installEditHistory();

  const Z = 2147483647; // max safe z-index — stays above whatever the host page uses
  const COLORS = { indigo: '#5635FB', indigoDark: '#4527d6', mint: '#02DEB5', ink: '#131723', danger: '#d64545', border: '#e6e7f0' };
  const SELECTOR_MISSING = "This selector isn't on the current page.";
  const POSITION_WARNING = 'This picks the element by its position on the page, so it may break if the page layout changes. pivitlab looks for it for up to 10 seconds.';
  const WRONG_WARNING = 'This selector matches nothing, and it follows a position on the page. It is probably wrong. Pick the element again.';
  const LATER_WARNING = "This element isn't on the page yet. It may appear on a later step, or after the page draws itself.";
  const HEADING_GOAL_WARNING = "This is a heading. People don't usually click headings, so this goal may never be reached. Pick a button or a link.";
  const TEXT_GOAL_WARNING = 'This is text, not a button or a link. Pick the thing people click.';
  const FIT_GOAL_WARNING = "This isn't a button or a link. A click on it may never be counted. Pick the thing people click.";
  let experimentId = '';

  let allChanges = [];       // the full working set — both already-saved and new-this-session
  let allGoals = [];         // this variant's click/url goals, same idea
  let savedSnapshot = '';    // canonical form of what's actually saved on the server, for the dirty check
  let experimentName = '';
  let variantName = '';
  let experimentStatus = '';
  let experimentStatusLabel = '';
  let editWarning = '';
  let contentRevision = 1;
  let history = null;
  let historyQuiet = false;
  let savePhase = 'idle';
  let saveError = '';
  let savedState = { changes: [], goals: [], stepsNote: '' };
  let liveStateEl, revisionEl, saveErrorEl, saveErrorText, undoBtn, redoBtn;
  let goalsScope = 'shared';
  let pickingActive = false;
  let stepsNote = '';
  const REPLAY_WARNING = 'Apply without reloading runs the change list again on this screen, so you stay on this step. Reloading goes back to the first step.';
  let hoveredEl = null;
  let changesListOpen = false;
  let goalsListOpen = false;

  // --- DOM mutation primitives (same semantics as snippet/ab.js's applyChange,
  // kept as its own copy so this file has no runtime dependency on ab.js). ---

  // The book is the same one snippet/ab.js keeps, so a replay can drop every
  // inserted block before the list is applied again. Text nodes have no
  // attribute, so they live on the book. Elements also carry data-pivit-insert.
  function editorInsertBook() {
    if (!document.__pivitInserted || typeof document.__pivitInserted.length !== 'number') {
      document.__pivitInserted = [];
    }
    return document.__pivitInserted;
  }

  function removeInsertedNode(node) {
    if (!node) return;
    try {
      if (typeof node.remove === 'function') node.remove();
    } catch (err) { /* already gone */ }
  }

  function clearInsertedNodes() {
    if (window.PivitRuntime && typeof window.PivitRuntime.clearInserted === 'function') {
      window.PivitRuntime.clearInserted(document);
      return;
    }
    const book = document.__pivitInserted;
    if (book && typeof book.length === 'number') {
      const records = book.splice(0, book.length);
      records.forEach((record) => {
        const nodes = record && record.nodes;
        if (!nodes) return;
        for (let i = 0; i < nodes.length; i++) removeInsertedNode(nodes[i]);
      });
    }
    const root = document.documentElement || document.body;
    const tagged = [];
    function walk(node) {
      const kids = node && node.children;
      if (!kids) return;
      for (let i = 0; i < kids.length; i++) {
        const child = kids[i];
        if (!child || child.nodeType !== 1) continue;
        if (child.getAttribute && child.getAttribute('data-pivit-insert') != null) tagged.push(child);
        walk(child);
      }
    }
    walk(root);
    tagged.forEach(removeInsertedNode);
  }

  function insertedKeyIndex(key) {
    const raw = String(key == null ? '' : key);
    const cut = raw.lastIndexOf(':');
    return cut === -1 ? raw : raw.slice(cut + 1);
  }

  function nodeStillThere(node) {
    if (!node) return false;
    if (node.isConnected === false) return false;
    if (node.isConnected === true) return true;
    return !!(node.parentElement || node.parentNode);
  }

  // Insert above or below, replacing a block this change already added.
  function placeEditorInsert(el, change, key, which) {
    const book = editorInsertBook();
    const index = insertedKeyIndex(key);
    const selector = change.selector || '';
    const dropping = [];
    for (let i = 0; i < book.length; i++) {
      const record = book[i];
      if (!record) continue;
      const sameAnchor = record.anchor === el;
      const dead = !nodeStillThere(record.anchor);
      const sameIndex = insertedKeyIndex(record.key) === index;
      const sameKind = record.type === change.type && (record.selector || '') === selector && sameIndex;
      if (!((sameAnchor && sameKind) || (dead && record.key === key))) continue;
      const nodes = record.nodes || [];
      for (let n = 0; n < nodes.length; n++) {
        if (dropping.indexOf(nodes[n]) === -1) dropping.push(nodes[n]);
      }
    }
    let boundary = which === 'before' ? el.previousSibling : el.nextSibling;
    while (boundary && dropping.indexOf(boundary) !== -1) {
      boundary = which === 'before' ? boundary.previousSibling : boundary.nextSibling;
    }
    for (let i = book.length - 1; i >= 0; i--) {
      const record = book[i];
      if (!record) continue;
      const sameAnchor = record.anchor === el;
      const dead = !nodeStillThere(record.anchor);
      const sameIndex = insertedKeyIndex(record.key) === index;
      const sameKind = record.type === change.type && (record.selector || '') === selector && sameIndex;
      if (!((sameAnchor && sameKind) || (dead && record.key === key))) continue;
      const nodes = record.nodes || [];
      for (let n = 0; n < nodes.length; n++) removeInsertedNode(nodes[n]);
      book.splice(i, 1);
    }
    el.insertAdjacentHTML(which === 'before' ? 'beforebegin' : 'afterend', change.value || '');
    const nodes = [];
    let cursor = which === 'before' ? el.previousSibling : el.nextSibling;
    while (cursor && cursor !== boundary) {
      const step = which === 'before' ? cursor.previousSibling : cursor.nextSibling;
      nodes.push(cursor);
      cursor = step;
    }
    nodes.forEach((node) => {
      if (node && node.nodeType === 1 && node.setAttribute && node.getAttribute('data-pivit-insert') == null) {
        node.setAttribute('data-pivit-insert', key);
      }
    });
    book.push({
      key: key,
      type: change.type,
      selector: selector,
      value: typeof change.value === 'string' ? change.value : '',
      anchor: el,
      nodes: nodes,
    });
  }

  function applyChange(change, key) {
    // Raw CSS isn't tied to a matched element — own <style> tag per change, so a
    // typo in one block can't break the others (mirrors snippet/ab.js).
    if (change.type === 'stylesheet') {
      const styleEl = document.createElement('style');
      styleEl.setAttribute('data-pivit-css', '');
      styleEl.textContent = change.value || '';
      document.head.appendChild(styleEl);
      return;
    }
    // Whole-page CSS is one style tag. Applying the same text again does not
    // add another. Whole-page JS runs once for this document, with no element.
    if (change.type === 'page_css') {
      const css = typeof change.value === 'string' ? change.value : '';
      const styles = document.querySelectorAll('style[data-pivit-page-css]');
      for (let i = 0; i < styles.length; i++) {
        if ((styles[i].textContent || '') === css) return;
      }
      const styleEl = document.createElement('style');
      styleEl.setAttribute('data-pivit-page-css', '');
      styleEl.textContent = css;
      (document.head || document.documentElement).appendChild(styleEl);
      return;
    }
    if (change.type === 'banner') {
      if (window.PivitRuntime && typeof window.PivitRuntime.applyBanner === 'function') {
        window.PivitRuntime.applyBanner(document, change);
      }
      return;
    }
    if (change.type === 'page_js') {
      const root = document.documentElement || document;
      if (!root.__pivitPageJsRan || typeof root.__pivitPageJsRan !== 'object') {
        root.__pivitPageJsRan = Object.create(null);
      }
      const source = typeof change.value === 'string' ? change.value : '';
      if (root.__pivitPageJsRan[source]) return;
      root.__pivitPageJsRan[source] = true;
      if (!source) return;
      try {
        const result = new Function('document', source)(document);
        if (result && typeof result.then === 'function') {
          result.then(function () {}, function (err) {
            console.warn('[pivit-editor] page JS change failed:', err);
          });
        }
      } catch (e) {
        console.warn('[pivit-editor] page JS change failed:', e);
      }
      return;
    }
    const els = document.querySelectorAll(change.selector);
    els.forEach((el) => {
      switch (change.type) {
        case 'text': writeText(el, change.value); break;
        case 'html': el.innerHTML = change.value; break;
        case 'hide': el.style.display = 'none'; break;
        case 'show': el.style.display = ''; break;
        case 'style':
          if (window.PivitRuntime && typeof window.PivitRuntime.applyStyleProperties === 'function') {
            window.PivitRuntime.applyStyleProperties(el, change.value);
          } else if (change.value && typeof change.value === 'object' && el && el.style) {
            Object.keys(change.value).forEach((key) => {
              if (key === 'cssText' || change.value[key] == null || typeof change.value[key] === 'function') return;
              el.style[key] = change.value[key];
            });
          }
          break;
        case 'attr': if (change.attr) el.setAttribute(change.attr, change.value); break;
        case 'js': try { new Function('el', change.value)(el); } catch (e) { console.warn('[pivit-editor] js change failed:', e); } break;
        case 'remove': el.remove(); break;
        case 'delete': hideInline(el); break;
        case 'duplicate': {
          const clone = el.cloneNode(true);
          clone.removeAttribute('id');
          el.insertAdjacentElement('afterend', clone);
          break;
        }
        case 'insert_before': placeEditorInsert(el, change, key || ('edit:' + (change.selector || '')), 'before'); break;
        case 'insert_after': placeEditorInsert(el, change, key || ('edit:' + (change.selector || '')), 'after'); break;
        case 'replace': el.insertAdjacentHTML('afterend', change.value); el.remove(); break;
      }
    });
  }

  function hideInline(el) {
    if (!el || !el.style) return;
    if (typeof el.style.setProperty === 'function') el.style.setProperty('display', 'none', 'important');
    else el.style.display = 'none';
  }

  function showElement(el) {
    if (!el || !el.style) return;
    if (typeof el.style.removeProperty === 'function') el.style.removeProperty('display');
    else el.style.display = '';
  }

  function deleteLabel(change) {
    const label = String(change && change.label || '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (label) return label;
    const sel = change && change.selector ? String(change.selector).trim() : '';
    return sel || 'element';
  }

  // What a person would call this element. The words on it, then an
  // accessible name, then a plain word for the kind of element.
  function elementLabel(el) {
    if (!el || !el.tagName) return 'element';
    const attr = (name) => {
      const value = el.getAttribute && el.getAttribute(name);
      return value ? String(value).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
    };
    const visible = (typeof el.innerText === 'string' && el.innerText.trim())
      ? el.innerText
      : (el.textContent || '');
    const raw = String(visible).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim()
      || attr('aria-label') || attr('alt') || attr('title');
    if (raw) return raw.length > 80 ? raw.slice(0, 79).trim() + '…' : raw;
    const tag = String(el.tagName).toLowerCase();
    const words = {
      h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
      a: 'link', button: 'button', img: 'image', picture: 'image', svg: 'image',
      p: 'paragraph', section: 'section', form: 'form', input: 'field', textarea: 'field',
      select: 'field', nav: 'navigation', ul: 'list', ol: 'list', li: 'list item',
      header: 'header', footer: 'footer', aside: 'sidebar', figure: 'figure',
    };
    const word = words[tag] || 'element';
    const id = el.id && String(el.id).indexOf(':') === -1 ? String(el.id) : '';
    return id ? word + ' ' + id : word;
  }

  // Plain-English description of a change, for the Changes list.
  function describeChange(change) {
    const sel = change.selector;
    switch (change.type) {
      case 'text': return `Change text on ${sel}`;
      case 'html': return `Replace HTML on ${sel}`;
      case 'hide': return `Hide ${sel}`;
      case 'show': return `Show ${sel}`;
      case 'style': return `Inline styles on ${sel}`;
      case 'stylesheet': return sel ? `Add CSS rules (for ${sel})` : 'Custom CSS for this variant';
      case 'page_css': return 'Page CSS';
      case 'page_js': return 'Page JavaScript';
      case 'banner': {
        const place = change.position === 'bottom' ? 'bottom' : 'top';
        let extra = '';
        if (change.countdown === 'midnight') extra = ', counting down to UK midnight';
        else if (change.countdown === 'fixed') extra = ', counting down to a fixed time';
        return `Banner at the ${place}${extra}`;
      }
      case 'replace': return `Replace element ${sel}`;
      case 'attr': return `Set ${change.attr || 'attribute'} on ${sel}`;
      case 'js': return `Custom JS on ${sel}`;
      case 'remove': return `Remove ${sel}`;
      case 'delete': return `Deleted: ${deleteLabel(change)}`;
      case 'duplicate': return `Duplicate ${sel}`;
      case 'insert_before': return `Insert HTML above ${sel}`;
      case 'insert_after': return `Insert HTML below ${sel}`;
      default: return `${change.type} on ${sel}`;
    }
  }

  // What each editable change type's value is, for the single-field edit panel.
  // Not listed (so Remove-only): duplicate/remove/hide/show have no content to
  // edit, and 'style' (inline-style object) / 'attr' (attr + value) predate the
  // visual editor and don't fit one text box — remove and re-add via CSS/JS.
  const EDIT_META = {
    text: { label: 'Text', hint: 'Plain text. Icons and other parts inside the element stay put.' },
    html: { label: 'HTML', hint: 'Replaces everything inside the element.' },
    replace: { label: 'HTML', hint: 'Replaces the whole element.' },
    insert_before: { label: 'HTML', hint: 'Inserted directly above the element.' },
    insert_after: { label: 'HTML', hint: 'Inserted directly below the element.' },
    stylesheet: { label: 'CSS', hint: 'Plain CSS, applied to the whole page. Use !important to override the site.' },
    js: { label: 'JavaScript', hint: '"el" is the selected element.' },
  };
  function isEditable(change) {
    if (!change) return false;
    if (change.type === 'page_css' || change.type === 'page_js' || change.type === 'banner') return true;
    return !!EDIT_META[change.type];
  }

  // --- Selector computation (same approach as snippet/picker-bookmarklet.js) ---
  function cssEscape(str) {
    return window.CSS && CSS.escape ? CSS.escape(str) : str.replace(/([^a-zA-Z0-9_-])/g, '\\$1');
  }
  // The visitor snippet owns this, so a selector confirmed here is the one
  // that gets saved and applied. The copy below is only if that script is missing.
  function getSelector(el) {
    if (window.PivitRuntime && typeof window.PivitRuntime.uniqueSelector === 'function') {
      return window.PivitRuntime.uniqueSelector(el, document);
    }
    if (!el || !el.tagName) return '';
    const tag = el.tagName.toLowerCase();
    function one(selector) {
      try {
        const list = document.querySelectorAll(selector);
        return list.length === 1 && list[0] === el;
      } catch (err) { return false; }
    }
    function attrSel(name) {
      const value = el.getAttribute && el.getAttribute(name);
      if (!value) return '';
      return tag + '[' + name + '="' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"]';
    }
    if (el.id && String(el.id).indexOf(':') === -1 && one('#' + cssEscape(el.id))) return '#' + cssEscape(el.id);
    const stableAttrs = ['data-testid', 'data-test', 'data-cy', 'data-id', 'name', 'aria-label'];
    for (let i = 0; i < stableAttrs.length; i++) {
      const candidate = attrSel(stableAttrs[i]);
      if (candidate && one(candidate)) return candidate;
    }
    if (el.id) return '#' + cssEscape(el.id);
    const path = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body) {
      let part = node.tagName.toLowerCase();
      if (typeof node.className === 'string' && node.className.trim()) {
        const classes = node.className.trim().split(/\s+/).slice(0, 2).map(cssEscape);
        if (classes.length) part += '.' + classes.join('.');
      }
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
      path.unshift(part);
      node = parent;
    }
    return path.join(' > ');
  }

  // --- API calls (token in the query string — no cookies involved at all) ---
  function editorFetch(url, options) {
    return fetch(url, Object.assign({ cache: 'no-store' }, options || {}));
  }
  async function readBody(res) {
    return res.json().catch(() => ({}));
  }
  function errorFromResponse(body, status) {
    const err = new Error((body && (body.error || body.message)) || `HTTP ${status}`);
    err.body = body || {};
    err.status = status;
    return err;
  }
  async function fetchVariant() {
    const res = await editorFetch(`${API_BASE}/api/editor/variants/${VARIANT_ID}?token=${encodeURIComponent(TOKEN)}`);
    const body = await readBody(res);
    if (!res.ok) throw errorFromResponse(body, res.status);
    return body;
  }
  async function saveWorkingSet(changes, goals) {
    const res = await editorFetch(`${API_BASE}/api/editor/variants/${VARIANT_ID}?token=${encodeURIComponent(TOKEN)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes, goals, steps_note: stepsNote.replace(/\s+/g, ' ').trim() }),
    });
    const body = await readBody(res);
    if (!res.ok) throw errorFromResponse(body, res.status);
    return body;
  }

  // --- Working-set persistence across a reload ---
  // Keyed by experiment and variant. A buffer for another test is ignored and
  // removed, so switching experiments cannot replay the previous changes.
  function storageKey() {
    return `pivit_editor_changes_${experimentId}_${VARIANT_ID}`;
  }
  function legacyStorageKey() {
    return `pivit_editor_changes_${VARIANT_ID}`;
  }
  function parseStored(raw) {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return { changes: parsed, goals: null, experimentId: '', variantId: '' };
      if (parsed && Array.isArray(parsed.changes)) {
        return {
          changes: parsed.changes,
          goals: Array.isArray(parsed.goals) ? parsed.goals : null,
          stepsNote: typeof parsed.stepsNote === 'string' ? parsed.stepsNote : null,
          experimentId: parsed.experimentId || '',
          variantId: parsed.variantId || '',
          history: parsed.history && typeof parsed.history === 'object' ? parsed.history : null,
        };
      }
    } catch (e) { /* ignore malformed buffers */ }
    return null;
  }
  function storedIsForThisVariant(parsed) {
    if (!parsed) return false;
    if (parsed.experimentId && parsed.experimentId !== experimentId) return false;
    if (parsed.variantId && parsed.variantId !== VARIANT_ID) return false;
    return true;
  }
  function workingPayload() {
    return JSON.stringify({
      experimentId,
      variantId: VARIANT_ID,
      changes: allChanges,
      goals: allGoals,
      stepsNote,
      history: history ? history.toJSON() : null,
    });
  }
  function browserStore(name) {
    try { return name === 'local' ? localStorage : sessionStorage; }
    catch (e) { return null; }
  }
  function persistWorkingSet() {
    const payload = workingPayload();
    [browserStore('session'), browserStore('local')].forEach((store) => {
      if (!store) return;
      try { store.setItem(storageKey(), payload); } catch (e) { /* quota or private mode */ }
    });
  }
  function readStoreItem(store, key) {
    if (!store) return null;
    try { return parseStored(store.getItem(key)); }
    catch (e) { return null; }
  }
  function readPersistedWorkingSet() {
    const sessionStore = browserStore('session');
    const localStore = browserStore('local');
    const current = readStoreItem(sessionStore, storageKey());
    if (storedIsForThisVariant(current)) return current;
    const local = readStoreItem(localStore, storageKey());
    if (storedIsForThisVariant(local)) return local;
    const legacy = readStoreItem(sessionStore, legacyStorageKey());
    if (storedIsForThisVariant(legacy)) return legacy;
    const legacyLocal = readStoreItem(localStore, legacyStorageKey());
    if (storedIsForThisVariant(legacyLocal)) return legacyLocal;
    return null;
  }
  function clearPersistedWorkingSet() {
    [browserStore('session'), browserStore('local')].forEach((store) => {
      if (!store) return;
      try {
        store.removeItem(storageKey());
        store.removeItem(legacyStorageKey());
      } catch (e) { /* ignore */ }
    });
  }
  function clearStoreKeys(store, keep) {
    if (!store) return;
    try {
      const current = parseStored(store.getItem(keep));
      if (store.getItem(keep) && !storedIsForThisVariant(current)) store.removeItem(keep);
      const keys = [];
      for (let i = 0; i < store.length; i++) keys.push(store.key(i));
      keys.forEach((key) => {
        if (key && key.indexOf('pivit_editor_changes_') === 0 && key !== keep) store.removeItem(key);
      });
    } catch (e) { /* ignore */ }
  }
  function clearStaleEditorState() {
    const keep = storageKey();
    clearStoreKeys(browserStore('session'), keep);
    clearStoreKeys(browserStore('local'), keep);
  }

  // Edit or remove on an EXISTING change can't reliably be undone in place —
  // there's no generic way to reverse an arbitrary DOM mutation. Instead:
  // persist the updated array, then reload onto a clean DOM and replay it.
  function reloadAndReplay() {
    persistWorkingSet();
    window.location.reload();
  }

  // Run the working list on the DOM that is already on screen. Identical page
  // JavaScript does not run a second time. A changed page script does. Style
  // tags this editor added are replaced, so an edited page CSS block does not
  // sit on top of the old one. Inserted HTML is removed first, then each
  // insert is put back once, so an edit or a removal does not leave a copy.
  function replayOnPage() {
    persistWorkingSet();
    if (editorApplier && typeof editorApplier.disconnect === 'function') editorApplier.disconnect();
    editorApplier = null;
    clearInsertedNodes();
    // Snapshot first. A live list shrinks as each tag is removed, and a
    // deletion's hide rule has to go even when another stylesheet is present.
    const styles = Array.from(document.querySelectorAll('style[data-pivit-css], style[data-pivit-page-css]'));
    styles.forEach((style) => {
      if (style && typeof style.remove === 'function') style.remove();
    });
    const applier = ensureApplier();
    if (applier) applier.applyAll(allChanges, 'replay-' + Date.now() + '-' + (replaySerial += 1));
    else allChanges.forEach((change, i) => applyChange(change, 'edit:' + i));
    refreshToolbarState();
  }

  function spaEditing() {
    let script = null;
    try {
      script = document.querySelector('script[src*="ab.js"]') || document.querySelector('script[data-spa]');
    } catch (err) { script = null; }
    if (window.PivitRuntime && typeof window.PivitRuntime.spaNavigationEnabled === 'function') {
      return window.PivitRuntime.spaNavigationEnabled(script);
    }
    if (!script || typeof script.getAttribute !== 'function') return true;
    const raw = script.getAttribute('data-spa');
    if (raw == null) return true;
    return String(raw).trim().toLowerCase() !== 'off';
  }

  // An existing change on a single-page app can stay on this step, or reload
  // and go back to the first one. A page that has turned SPA handling off
  // still reloads, which is the clean replay.
  function finishExistingEdit() {
    if (!spaEditing()) {
      reloadAndReplay();
      return;
    }
    showReplayChoice({
      title: 'Update this change',
      detail: REPLAY_WARNING,
      onApply: () => replayOnPage(),
      onReload: () => reloadAndReplay(),
    });
  }

  // Key-order-independent serialisation: the server's JSONB column hands objects
  // back with its own key order, so a plain JSON.stringify comparison could call
  // identical content "unsaved".
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  function currentSnapshot() {
    return canon({
      changes: allChanges,
      goals: allGoals,
      steps_note: String(stepsNote || '').replace(/\s+/g, ' ').trim(),
    });
  }
  function isDirty() {
    return currentSnapshot() !== savedSnapshot;
  }

  function cloneEditorState(state) {
    const source = state && typeof state === 'object' ? state : {};
    return {
      changes: JSON.parse(JSON.stringify(Array.isArray(source.changes) ? source.changes : [])),
      goals: JSON.parse(JSON.stringify(Array.isArray(source.goals) ? source.goals : [])),
    };
  }

  function sameEditorState(left, right) {
    return JSON.stringify(cloneEditorState(left)) === JSON.stringify(cloneEditorState(right));
  }

  function createEditorHistory(initial, serialized) {
    const MAX = 50;
    let past = [];
    let present = cloneEditorState(initial);
    let future = [];
    if (serialized && serialized.present && typeof serialized.present === 'object') {
      past = Array.isArray(serialized.past) ? serialized.past.map(cloneEditorState) : [];
      present = cloneEditorState(serialized.present);
      future = Array.isArray(serialized.future) ? serialized.future.map(cloneEditorState) : [];
      if (past.length > MAX) past = past.slice(past.length - MAX);
    }
    function trim() {
      if (past.length > MAX) past = past.slice(past.length - MAX);
    }
    return {
      current: function () { return cloneEditorState(present); },
      canUndo: function () { return past.length > 0; },
      canRedo: function () { return future.length > 0; },
      push: function (next) {
        const incoming = cloneEditorState(next);
        if (sameEditorState(present, incoming)) return false;
        past.push(cloneEditorState(present));
        trim();
        present = incoming;
        future = [];
        return true;
      },
      undo: function () {
        if (!past.length) return null;
        future.push(cloneEditorState(present));
        present = past.pop();
        return cloneEditorState(present);
      },
      redo: function () {
        if (!future.length) return null;
        past.push(cloneEditorState(present));
        trim();
        present = future.pop();
        return cloneEditorState(present);
      },
      replacePresent: function (next) {
        present = cloneEditorState(next);
      },
      toJSON: function () {
        return {
          past: past.map(cloneEditorState),
          present: cloneEditorState(present),
          future: future.map(cloneEditorState),
        };
      },
    };
  }
  /* end editor history */

  function historyState() {
    return { changes: allChanges, goals: allGoals };
  }

  function noteEdit() {
    if (historyQuiet || !history) return;
    history.push(historyState());
    persistWorkingSet();
    refreshToolbarState();
  }

  function applyHistory(state) {
    if (!state) return;
    historyQuiet = true;
    allChanges = state.changes;
    allGoals = state.goals;
    historyQuiet = false;
    replayOnPage();
  }

  function onUndo() {
    if (!history || !history.canUndo()) return;
    applyHistory(history.undo());
  }

  function onRedo() {
    if (!history || !history.canRedo()) return;
    applyHistory(history.redo());
  }

  function typingTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return target.isContentEditable === true;
  }

  function onEditorKey(event) {
    if (!event || !(event.metaKey || event.ctrlKey)) return;
    const key = String(event.key || '').toLowerCase();
    if (key !== 'z') return;
    if (typingTarget(event.target)) return;
    event.preventDefault();
    if (typeof event.stopPropagation === 'function') event.stopPropagation();
    if (event.shiftKey) onRedo();
    else onUndo();
  }

  function installEditorKeys() {
    if (installEditorKeys.done) return;
    installEditorKeys.done = true;
    document.addEventListener('keydown', onEditorKey, true);
  }

  function cloneSaved(state) {
    const source = state || {};
    return {
      changes: JSON.parse(JSON.stringify(Array.isArray(source.changes) ? source.changes : [])),
      goals: JSON.parse(JSON.stringify(Array.isArray(source.goals) ? source.goals : [])),
      stepsNote: String(source.stepsNote || ''),
    };
  }

  function revisionLabel(value) {
    const n = Number(value);
    const revision = Number.isInteger(n) && n >= 1 ? n : 1;
    return 'Revision ' + revision;
  }

  function liveWord() {
    if (experimentStatus === 'running') return 'Live';
    if (experimentStatus === 'paused') return 'Paused';
    return 'Draft';
  }

  function liveDetail() {
    if (experimentStatus === 'running') return 'Visitors can see this test now.';
    if (experimentStatus === 'paused') return 'This test is paused. Visitors are not seeing it.';
    return 'This is a draft. Visitors are not seeing it yet.';
  }

  function paintSaveState() {
    if (!countEl) return;
    let label = 'Saved';
    let colour = '#0b7a62';
    if (savePhase === 'saving') {
      label = 'Saving…';
      colour = COLORS.ink;
    } else if (savePhase === 'failed') {
      label = 'Save failed';
      colour = COLORS.danger;
    } else if (isDirty()) {
      label = 'Unsaved changes';
      colour = '#8a5a00';
    }
    countEl.textContent = label;
    countEl.style.color = colour;
    countEl.style.fontWeight = '700';
    countEl.style.fontSize = '16px';
    if (saveErrorEl) {
      const show = savePhase === 'failed';
      saveErrorEl.style.display = show ? 'block' : 'none';
      if (saveErrorText) {
        saveErrorText.textContent = saveError || 'The save did not go through. Your changes are still here.';
      }
    }
    if (revisionEl) revisionEl.textContent = revisionLabel(contentRevision);
    if (liveStateEl) liveStateEl.textContent = liveWord();
  }

  function paintHistoryButtons() {
    if (!undoBtn || !redoBtn || !history) return;
    undoBtn.disabled = !history.canUndo();
    redoBtn.disabled = !history.canRedo();
    undoBtn.style.opacity = undoBtn.disabled ? '0.45' : '1';
    redoBtn.style.opacity = redoBtn.disabled ? '0.45' : '1';
  }

  function changesConfirmed(sent, returned) {
    if (!Array.isArray(returned)) return false;
    return canon(sent || []) === canon(returned);
  }

  // --- UI: a single floating root element, all children styled inline to stay
  // insulated from whatever CSS the host page already has. ---
  let root, toolbar, statusEl, modeStatusEl, browseBtn, selectBtn, stepsInput, countEl, actionPopup, panelEl, replayEl, changesListEl, goalsListEl, customCssBtn, bannerBtn, selectorWarnEl;
  let editorApplier = null;
  let replaySerial = 0;
  let scopePanelEl = null;
  let similarHits = [];
  const SIMILAR_CLASS = 'pivit-similar-hit';

  // Deliberately NOT `style.all = 'initial'` — that resets `display` to CSS's
  // initial value (inline), not a div's normal block default, which silently
  // breaks layout (discovered via testing: it made an invisible element cover
  // the toolbar's own button). Reset only the properties actually at risk of
  // inheriting something unwanted from the host page.
  function styleReset(el) {
    el.style.fontFamily = '-apple-system, "Segoe UI", Roboto, sans-serif';
    el.style.boxSizing = 'border-box';
    el.style.lineHeight = 'normal';
    el.style.textAlign = 'left';
    el.style.float = 'none';
    el.style.margin = '0';
  }

  // Archived edit and preview links stop here: no picking, no save, no changes
  // applied. The notice names the test this variant belongs to.
  function showExpiredNotice(data) {
    if (document.getElementById('pivit-expired-link')) return;
    const payload = data || {};
    const test = payload.test || {};
    const variant = payload.variant || {};
    const banner = document.createElement('div');
    styleReset(banner);
    banner.id = 'pivit-expired-link';
    banner.setAttribute('role', 'status');
    Object.assign(banner.style, {
      position: 'fixed', top: '0', left: '0', right: '0', zIndex: String(Z),
      background: '#fff8e8', color: '#3f3420', padding: '16px 20px', fontSize: '14px',
      lineHeight: '1.45', boxShadow: '0 2px 10px rgba(19,23,35,0.12)',
    });
    const title = document.createElement('div');
    styleReset(title);
    title.style.fontWeight = '700';
    title.style.marginBottom = '6px';
    title.textContent = payload.message || payload.error || 'This link has expired.';
    banner.appendChild(title);
    function line(label, value) {
      if (!value) return;
      const row = document.createElement('div');
      styleReset(row);
      row.appendChild(document.createTextNode(label + ': '));
      const strong = document.createElement('strong');
      styleReset(strong);
      strong.textContent = value;
      row.appendChild(strong);
      banner.appendChild(row);
    }
    line('Test', test.name);
    line('Variant', variant.name);
    line('Status', test.status_label || 'Archived');
    const url = typeof test.url === 'string' ? test.url : '';
    if (/^https?:\/\//i.test(url)) {
      const link = document.createElement('a');
      styleReset(link);
      link.href = url;
      link.textContent = test.link_label || 'Open the test in pivitlab';
      link.style.display = 'inline-block';
      link.style.marginTop = '8px';
      link.style.color = COLORS.indigoDark;
      link.style.fontWeight = '650';
      banner.appendChild(link);
    }
    document.body.appendChild(banner);
  }

  function identityRow(parent, label, value, id, colour) {
    const row = document.createElement('div');
    styleReset(row);
    row.style.fontSize = '12px';
    row.style.marginBottom = '2px';
    const lab = document.createElement('span');
    styleReset(lab);
    lab.style.color = '#6b6f83';
    lab.textContent = label + ' ';
    const val = document.createElement('span');
    styleReset(val);
    val.id = id;
    val.textContent = value || '—';
    val.style.fontWeight = '700';
    val.style.color = colour || COLORS.ink;
    val.style.wordBreak = 'break-word';
    row.appendChild(lab);
    row.appendChild(val);
    parent.appendChild(row);
  }

  function buildToolbar() {
    root = document.createElement('div');
    styleReset(root);
    root.style.position = 'fixed';
    root.style.zIndex = String(Z);
    root.style.bottom = '20px';
    root.style.right = '20px';
    document.body.appendChild(root);

    toolbar = document.createElement('div');
    styleReset(toolbar);
    Object.assign(toolbar.style, {
      background: '#fff', border: `1px solid ${COLORS.border}`, borderRadius: '12px',
      boxShadow: '0 8px 28px rgba(19,23,35,0.18)', padding: '14px', width: '300px',
      fontSize: '13px', color: COLORS.ink, maxHeight: '80vh', overflowY: 'auto',
    });
    root.appendChild(toolbar);

    const title = document.createElement('div');
    styleReset(title);
    title.style.fontWeight = '700';
    title.style.marginBottom = '2px';
    title.textContent = 'pivitlab editor';
    toolbar.appendChild(title);

    liveStateEl = document.createElement('div');
    styleReset(liveStateEl);
    liveStateEl.id = 'pivit-live-state';
    liveStateEl.textContent = liveWord();
    Object.assign(liveStateEl.style, {
      fontSize: '18px', fontWeight: '750', marginTop: '8px',
      color: experimentStatus === 'running' ? '#0b7a62' : COLORS.ink,
    });
    toolbar.appendChild(liveStateEl);

    const liveDetailEl = document.createElement('div');
    styleReset(liveDetailEl);
    liveDetailEl.id = 'pivit-live-detail';
    liveDetailEl.textContent = liveDetail();
    Object.assign(liveDetailEl.style, {
      fontSize: '14px', lineHeight: '1.4', color: COLORS.ink, margin: '2px 0 8px',
    });
    toolbar.appendChild(liveDetailEl);

    revisionEl = document.createElement('div');
    styleReset(revisionEl);
    revisionEl.id = 'pivit-revision';
    revisionEl.textContent = revisionLabel(contentRevision);
    Object.assign(revisionEl.style, {
      fontSize: '16px', fontWeight: '700', marginBottom: '10px', color: COLORS.ink,
    });
    toolbar.appendChild(revisionEl);

    const identity = document.createElement('div');
    styleReset(identity);
    identity.id = 'pivit-editor-identity';
    identity.style.marginBottom = '10px';
    const statusColor = { draft: '#6b6f83', running: '#0b7a62', paused: '#8a5a00', archived: '#8a2d2d' };
    identityRow(identity, 'Test', experimentName, 'pivit-editor-test');
    identityRow(identity, 'Variant', variantName, 'pivit-editor-variant');
    identityRow(identity, 'Status', experimentStatusLabel || experimentStatus, 'pivit-editor-status', statusColor[experimentStatus]);
    toolbar.appendChild(identity);

    if (editWarning) {
      const live = document.createElement('div');
      styleReset(live);
      live.id = 'pivit-editor-live';
      live.setAttribute('role', 'note');
      Object.assign(live.style, {
        background: '#f4f1ff', color: '#3d2e86', borderRadius: '8px', padding: '8px 10px',
        fontSize: '12px', lineHeight: '1.4', marginBottom: '10px',
      });
      live.textContent = editWarning;
      toolbar.appendChild(live);
    }

    selectorWarnEl = document.createElement('div');
    styleReset(selectorWarnEl);
    selectorWarnEl.id = 'pivit-selector-warning';
    selectorWarnEl.setAttribute('role', 'status');
    Object.assign(selectorWarnEl.style, {
      display: 'none', background: '#fff6e8', color: '#8a5a00', borderRadius: '8px', padding: '8px 10px',
      fontSize: '12px', lineHeight: '1.4', marginBottom: '10px',
    });
    toolbar.appendChild(selectorWarnEl);

    const modeRow = document.createElement('div');
    styleReset(modeRow);
    modeRow.id = 'pivit-mode-switch';
    modeRow.setAttribute('role', 'group');
    modeRow.setAttribute('aria-label', 'Mode');
    Object.assign(modeRow.style, {
      display: 'flex', marginBottom: '8px', border: `1px solid ${COLORS.border}`,
      borderRadius: '8px', overflow: 'hidden',
    });
    browseBtn = makeButton('Browse', COLORS.indigo, () => setEditorMode(false));
    selectBtn = makeButton('Select', '#f0f0f7', () => setEditorMode(true));
    [browseBtn, selectBtn].forEach((btn) => {
      btn.style.flex = '1';
      btn.style.margin = '0';
      btn.style.borderRadius = '0';
      btn.style.width = 'auto';
    });
    browseBtn.id = 'pivit-browse-btn';
    selectBtn.id = 'pivit-pick-btn';
    modeRow.appendChild(browseBtn);
    modeRow.appendChild(selectBtn);
    toolbar.appendChild(modeRow);

    modeStatusEl = document.createElement('div');
    styleReset(modeStatusEl);
    modeStatusEl.id = 'pivit-mode-status';
    modeStatusEl.setAttribute('role', 'status');
    Object.assign(modeStatusEl.style, {
      color: COLORS.ink, fontSize: '12px', lineHeight: '1.4', marginBottom: '10px',
    });
    toolbar.appendChild(modeStatusEl);

    const noteLabel = document.createElement('label');
    styleReset(noteLabel);
    noteLabel.htmlFor = 'pivit-steps-note-input';
    noteLabel.textContent = 'Steps note';
    Object.assign(noteLabel.style, {
      display: 'block', fontSize: '12px', fontWeight: '600', marginBottom: '4px',
    });
    toolbar.appendChild(noteLabel);

    stepsInput = document.createElement('input');
    styleReset(stepsInput);
    stepsInput.id = 'pivit-steps-note-input';
    stepsInput.maxLength = 280;
    stepsInput.placeholder = 'Click Continue twice';
    stepsInput.value = stepsNote;
    stepsInput.setAttribute('spellcheck', 'true');
    Object.assign(stepsInput.style, {
      display: 'block', width: '100%', padding: '8px 10px', marginBottom: '4px',
      border: `1px solid ${COLORS.border}`, borderRadius: '8px', fontSize: '12px',
      color: COLORS.ink, background: '#fff',
    });
    stepsInput.addEventListener('input', () => {
      stepsNote = stepsInput.value;
      persistWorkingSet();
      refreshToolbarState();
    });
    toolbar.appendChild(stepsInput);

    const noteHint = document.createElement('div');
    styleReset(noteHint);
    Object.assign(noteHint.style, {
      fontSize: '11px', color: '#6b6f83', lineHeight: '1.4', marginBottom: '10px',
    });
    noteHint.textContent = 'Shown in this editor and in previews. Say how to reach this step.';
    toolbar.appendChild(noteHint);

    statusEl = document.createElement('div');
    styleReset(statusEl);
    statusEl.style.color = '#6b6f83';
    statusEl.style.fontSize = '12px';
    statusEl.style.marginBottom = '10px';
    toolbar.appendChild(statusEl);

    const wholePageBtn = makeButton('Whole page', '#f0f0f7', () => openWholePagePanel(null));
    wholePageBtn.style.width = '100%';
    wholePageBtn.style.color = COLORS.ink;
    wholePageBtn.style.marginTop = '6px';
    wholePageBtn.id = 'pivit-whole-page';
    toolbar.appendChild(wholePageBtn);

    customCssBtn = makeButton('Custom CSS', '#f0f0f7', () => openCustomCssPanel());
    customCssBtn.style.width = '100%';
    customCssBtn.style.color = COLORS.ink;
    customCssBtn.style.marginTop = '6px';
    customCssBtn.id = 'pivit-custom-css';
    toolbar.appendChild(customCssBtn);

    bannerBtn = makeButton('Insert banner', '#f0f0f7', () => openBannerPanel());
    bannerBtn.style.width = '100%';
    bannerBtn.style.color = COLORS.ink;
    bannerBtn.style.marginTop = '6px';
    bannerBtn.id = 'pivit-insert-banner';
    toolbar.appendChild(bannerBtn);

    // --- Changes list (collapsible) ---
    const listToggle = makeButton('Changes (0)', '#f0f0f7', toggleChangesList);
    listToggle.style.width = '100%';
    listToggle.style.color = COLORS.ink;
    listToggle.style.marginTop = '6px';
    listToggle.id = 'pivit-changes-toggle';
    toolbar.appendChild(listToggle);

    changesListEl = document.createElement('div');
    styleReset(changesListEl);
    changesListEl.style.display = 'none';
    changesListEl.style.marginTop = '6px';
    toolbar.appendChild(changesListEl);

    // --- Goals list (collapsible) ---
    const goalsToggle = makeButton('Goals (0)', '#f0f0f7', toggleGoalsList);
    goalsToggle.style.width = '100%';
    goalsToggle.style.color = COLORS.ink;
    goalsToggle.style.marginTop = '6px';
    goalsToggle.id = 'pivit-goals-toggle';
    toolbar.appendChild(goalsToggle);

    goalsListEl = document.createElement('div');
    styleReset(goalsListEl);
    goalsListEl.style.display = 'none';
    goalsListEl.style.marginTop = '6px';
    toolbar.appendChild(goalsListEl);

    const historyRow = document.createElement('div');
    styleReset(historyRow);
    historyRow.id = 'pivit-history-actions';
    Object.assign(historyRow.style, { display: 'flex', gap: '6px', marginTop: '8px' });
    undoBtn = makeButton('Undo', '#f0f0f7', onUndo);
    redoBtn = makeButton('Redo', '#f0f0f7', onRedo);
    [undoBtn, redoBtn].forEach((btn) => {
      btn.style.flex = '1';
      btn.style.color = COLORS.ink;
      btn.style.fontSize = '14px';
    });
    undoBtn.id = 'pivit-undo';
    redoBtn.id = 'pivit-redo';
    undoBtn.setAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
    redoBtn.setAttribute('aria-keyshortcuts', 'Control+Shift+Z Meta+Shift+Z');
    historyRow.appendChild(undoBtn);
    historyRow.appendChild(redoBtn);
    toolbar.appendChild(historyRow);

    countEl = document.createElement('div');
    styleReset(countEl);
    countEl.id = 'pivit-save-state';
    countEl.setAttribute('role', 'status');
    countEl.style.fontSize = '16px';
    countEl.style.fontWeight = '700';
    countEl.style.color = '#6b6f83';
    countEl.style.margin = '10px 0';
    toolbar.appendChild(countEl);

    saveErrorEl = document.createElement('div');
    styleReset(saveErrorEl);
    saveErrorEl.id = 'pivit-save-error';
    saveErrorEl.setAttribute('role', 'alert');
    Object.assign(saveErrorEl.style, {
      display: 'none', background: '#fdeaea', color: '#8a2d2d', borderRadius: '8px',
      padding: '12px', marginBottom: '10px', fontSize: '15px', lineHeight: '1.45', fontWeight: '650',
    });
    saveErrorText = document.createElement('div');
    styleReset(saveErrorText);
    saveErrorText.id = 'pivit-save-error-text';
    saveErrorEl.appendChild(saveErrorText);
    const retryBtn = makeButton('Retry', COLORS.indigo, onSave);
    retryBtn.id = 'pivit-save-retry';
    retryBtn.style.width = '100%';
    retryBtn.style.marginTop = '8px';
    saveErrorEl.appendChild(retryBtn);
    toolbar.appendChild(saveErrorEl);

    const saveBtn = makeButton('💾 Save', COLORS.mint, onSave);
    saveBtn.id = 'pivit-save';
    saveBtn.style.width = '100%';
    saveBtn.style.color = COLORS.ink;
    toolbar.appendChild(saveBtn);

    const resetBtn = makeButton('Reset this variant', '#f0f0f7', resetVariant);
    resetBtn.id = 'pivit-reset-variant';
    resetBtn.style.width = '100%';
    resetBtn.style.color = COLORS.ink;
    resetBtn.style.marginTop = '8px';
    resetBtn.style.fontSize = '14px';
    toolbar.appendChild(resetBtn);

    const removeAllBtn = makeButton('Remove all changes', '#fdeaea', removeAllChanges);
    removeAllBtn.id = 'pivit-remove-all';
    removeAllBtn.style.width = '100%';
    removeAllBtn.style.color = COLORS.danger;
    removeAllBtn.style.marginTop = '8px';
    removeAllBtn.style.fontSize = '14px';
    toolbar.appendChild(removeAllBtn);

    const previewRow = document.createElement('div');
    styleReset(previewRow);
    previewRow.style.display = 'flex';
    previewRow.style.gap = '6px';
    previewRow.style.marginTop = '8px';
    ['Desktop', 'Tablet', 'Mobile'].forEach((label) => {
      const btn = makeButton(label, '#f0f0f7', () => openPreview(label.toLowerCase()));
      btn.style.flex = '1';
      btn.style.color = COLORS.ink;
      btn.style.fontSize = '11px';
      btn.style.padding = '6px 4px';
      previewRow.appendChild(btn);
    });
    toolbar.appendChild(previewRow);

    const hint = document.createElement('div');
    styleReset(hint);
    hint.style.fontSize = '11px';
    hint.style.color = '#6b6f83';
    hint.style.marginTop = '8px';
    hint.textContent = 'Preview shows the last save, not unsaved edits. Desktop, tablet and mobile run the saved variant, including a banner and whole-page CSS and JavaScript.';
    toolbar.appendChild(hint);

    installEditorKeys();
    refreshToolbarState();
  }

  function makeButton(label, bg, onClick) {
    const btn = document.createElement('button');
    styleReset(btn);
    btn.textContent = label;
    Object.assign(btn.style, {
      display: 'block', background: bg, color: '#fff', border: 'none', borderRadius: '8px',
      padding: '10px 14px', fontWeight: '600', fontSize: '13px', cursor: 'pointer', marginTop: '0',
    });
    btn.addEventListener('click', onClick);
    return btn;
  }

  function toggleChangesList() {
    changesListOpen = !changesListOpen;
    renderChangesList();
  }

  function renderChangesList() {
    const toggleBtn = document.getElementById('pivit-changes-toggle');
    if (toggleBtn) toggleBtn.textContent = `Changes (${allChanges.length}) ${changesListOpen ? '▲' : '▼'}`;
    changesListEl.style.display = changesListOpen ? 'block' : 'none';
    changesListEl.innerHTML = '';

    if (allChanges.length === 0) {
      const empty = document.createElement('div');
      styleReset(empty);
      empty.style.fontSize = '12px';
      empty.style.color = '#6b6f83';
      empty.style.padding = '6px 2px';
      empty.textContent = 'No changes yet. Select an element, choose Whole page, or insert a banner.';
      changesListEl.appendChild(empty);
      return;
    }

    allChanges.forEach((change, idx) => {
      const row = document.createElement('div');
      styleReset(row);
      Object.assign(row.style, {
        padding: '8px', marginTop: '6px', background: '#fafafe', border: `1px solid ${COLORS.border}`,
        borderRadius: '8px', fontSize: '12px',
      });

      const desc = document.createElement('div');
      styleReset(desc);
      desc.style.marginBottom = '6px';
      desc.style.color = COLORS.ink;
      desc.style.wordBreak = 'break-word';
      desc.textContent = describeChange(change);
      row.appendChild(desc);

      if (change && selectorMissing(change.selector)) {
        const warn = document.createElement('div');
        styleReset(warn);
        Object.assign(warn.style, {
          color: '#8a5a00', fontSize: '12px', lineHeight: '1.4', marginBottom: '6px',
        });
        warn.textContent = SELECTOR_MISSING;
        row.appendChild(warn);
      }

      const btnRow = document.createElement('div');
      styleReset(btnRow);
      btnRow.style.display = 'flex';
      btnRow.style.gap = '6px';

      if (isEditable(change)) {
        const editBtn = makeButton('Edit', '#f0f0f7', () => editChangeAtIndex(idx));
        editBtn.style.color = COLORS.ink;
        editBtn.style.fontSize = '11px';
        editBtn.style.padding = '5px 10px';
        btnRow.appendChild(editBtn);
      }
      if (change && change.type === 'delete') {
        const undoBtn = makeButton('Undo', '#f0f0f7', () => undoDeleteAtIndex(idx));
        undoBtn.style.color = COLORS.ink;
        undoBtn.style.fontSize = '11px';
        undoBtn.style.padding = '5px 10px';
        btnRow.appendChild(undoBtn);
      } else {
        const removeBtn = makeButton('Remove', '#fdeaea', () => removeChangeAtIndex(idx));
        removeBtn.style.color = COLORS.danger;
        removeBtn.style.fontSize = '11px';
        removeBtn.style.padding = '5px 10px';
        btnRow.appendChild(removeBtn);
      }

      row.appendChild(btnRow);
      changesListEl.appendChild(row);
    });
  }

  function toggleGoalsList() {
    goalsListOpen = !goalsListOpen;
    renderGoalsList();
  }

  function describeGoal(g) {
    const type = g.type || 'click';
    if (type === 'url') {
      return `Visit goal "${g.name || g.id || g.url_match}" — URL ${g.match && g.match !== 'contains' ? g.match : 'contains'} ${g.url_match}`;
    }
    if (type === 'element') {
      return `Element appears "${g.name || g.id || g.selector}" — ${g.selector}`;
    }
    return `Click goal "${g.name || g.id || g.selector}" on ${g.selector}`;
  }

  function renderGoalsList() {
    const toggleBtn = document.getElementById('pivit-goals-toggle');
    if (toggleBtn) toggleBtn.textContent = `Goals (${allGoals.length}) ${goalsListOpen ? '▲' : '▼'}`;
    goalsListEl.style.display = goalsListOpen ? 'block' : 'none';
    goalsListEl.innerHTML = '';

    if (allGoals.length === 0) {
      const empty = document.createElement('div');
      styleReset(empty);
      Object.assign(empty.style, { fontSize: '12px', color: '#6b6f83', padding: '6px 2px' });
      empty.textContent = 'No goals yet — select an element, then "Set as goal" for a click, or "When this appears" for an element that appears later.';
      goalsListEl.appendChild(empty);
      return;
    }
    allGoals.forEach((goal, idx) => {
      const row = document.createElement('div');
      styleReset(row);
      Object.assign(row.style, { padding: '8px', marginTop: '6px', background: '#fafafe', border: `1px solid ${COLORS.border}`, borderRadius: '8px', fontSize: '12px' });
      const desc = document.createElement('div');
      styleReset(desc);
      Object.assign(desc.style, { marginBottom: '6px', color: COLORS.ink, wordBreak: 'break-word' });
      desc.textContent = describeGoal(goal);
      row.appendChild(desc);
      const removeBtn = makeButton('Remove', '#fdeaea', () => {
        if (!confirm(`Remove this goal?\n\n${describeGoal(goal)}`)) return;
        allGoals.splice(idx, 1);
        noteEdit(); // goals don't touch the page, so no reload needed
      });
      Object.assign(removeBtn.style, { color: COLORS.danger, fontSize: '11px', padding: '5px 10px' });
      row.appendChild(removeBtn);
      goalsListEl.appendChild(row);
    });
  }

  // A deletion only hides the node, so putting it back does not need a
  // reload. Clearing the inline hide and replaying the list drops the
  // stylesheet rule as well. The element is back for this editing session.
  // Save to keep that.
  function undoDeleteAtIndex(idx) {
    const change = allChanges[idx];
    if (!change || change.type !== 'delete') return;
    let nodes = [];
    try { nodes = Array.from(document.querySelectorAll(change.selector)); }
    catch (err) { nodes = []; }
    nodes.forEach(showElement);
    allChanges.splice(idx, 1);
    noteEdit();
    replayOnPage();
  }

  function removeChangeAtIndex(idx) {
    const change = allChanges[idx];
    if (!change) return;
    if (!spaEditing()) {
      if (!confirm(`Remove this change?\n\n${describeChange(change)}\n\nThe page will reload to show the result.`)) return;
      allChanges.splice(idx, 1);
      noteEdit();
      finishExistingEdit();
      return;
    }
    showReplayChoice({
      title: 'Remove this change?',
      detail: describeChange(change) + '\n\n' + REPLAY_WARNING,
      onApply: () => { allChanges.splice(idx, 1); noteEdit(); replayOnPage(); },
      onReload: () => { allChanges.splice(idx, 1); noteEdit(); reloadAndReplay(); },
    });
  }

  function editChangeAtIndex(idx) {
    const change = allChanges[idx];
    if (change && change.type === 'banner') { openBannerPanel(idx); return; }
    if (change && (change.type === 'page_css' || change.type === 'page_js')) { openWholePagePanel(idx); return; }
    // Variant-level custom CSS has no element selector. Element stylesheet
    // entries still open with the HTML / CSS / JS set.
    if (change.type === 'stylesheet' && !String(change.selector || '').trim()) { openCustomCssPanel(); return; }
    // The replace / stylesheet / js entries made together by "Edit element" are
    // edited together too, so tweaking one part never means re-adding the others.
    if (EDIT_SET_TYPES.indexOf(change.type) !== -1) { openEditSetPanel(null, change.selector, idx); return; }
    const meta = EDIT_META[change.type];
    showEditorPanel({
      title: describeChange(change),
      fields: [{ key: 'v', label: meta.label, value: typeof change.value === 'string' ? change.value : '', hint: meta.hint }],
      applyLabel: 'Save change',
      onApply: (v) => {
        const value = v.v.trim();
        if (!value) return { error: "This can't be empty — use Remove on the list entry to delete the change." };
        allChanges[idx] = { ...allChanges[idx], value };
        noteEdit();
        finishExistingEdit();
      },
    });
  }

  function variantStylesheetIndex() {
    return allChanges.findIndex((c) => c && c.type === 'stylesheet' && !String(c.selector || '').trim());
  }

  function bannerChangeIndex() {
    return allChanges.findIndex((c) => c && c.type === 'banner');
  }

  function refreshToolbarState() {
    paintSaveState();
    paintHistoryButtons();
    if (customCssBtn) customCssBtn.textContent = variantStylesheetIndex() === -1 ? 'Custom CSS' : 'Edit custom CSS';
    if (bannerBtn) bannerBtn.textContent = bannerChangeIndex() === -1 ? 'Insert banner' : 'Edit banner';
    paintModeSwitch();
    refreshSelectorWarning();
    renderChangesList();
    renderGoalsList();
  }

  function selectorMissing(selector) {
    const sel = String(selector || '').trim();
    if (!sel) return false;
    const found = matchesFor(sel);
    if (!found.valid) return true;
    return found.nodes.length === 0;
  }

  function refreshSelectorWarning() {
    if (!selectorWarnEl) return;
    const missing = (allChanges || []).some((change) => change && selectorMissing(change.selector));
    selectorWarnEl.style.display = missing ? 'block' : 'none';
    selectorWarnEl.textContent = missing ? SELECTOR_MISSING : '';
  }

  async function openPreview(device) {
    try {
      const res = await editorFetch(`${API_BASE}/api/editor/variants/${encodeURIComponent(VARIANT_ID)}/preview-token?token=${encodeURIComponent(TOKEN)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.preview_token) {
        if (data && data.code === 'archived') {
          showExpiredNotice(data);
          if (root && root.parentNode) root.parentNode.removeChild(root);
          return;
        }
        window.alert('This edit link has expired. Generate a new one from the pivitlab dashboard, then preview again.');
        return;
      }
      const url = new URL(window.location.href);
      url.searchParams.delete('ab_edit');
      url.searchParams.delete('token');
      url.searchParams.delete('pivit_device');
      url.searchParams.set('ab_preview', VARIANT_ID);
      url.searchParams.set('ab_preview_token', data.preview_token);
      // The shell frames this preview and reloads it when the device changes,
      // so JavaScript that runs once on load runs again. A sized popup does not.
      url.searchParams.set('pivit_device', device === 'tablet' || device === 'mobile' ? device : 'desktop');
      window.open(url.toString(), '_blank');
    } catch (err) {
      window.alert("Couldn't open the preview. Check your connection and try again.");
    }
  }

  // --- Browse / Select ---
  // Browse: clicks go to the site. Select: the next click picks an element.
  // After a pick, the editor returns to Browse so the next click is the site's.

  function paintModeSwitch() {
    if (!browseBtn || !selectBtn || !modeStatusEl) return;
    const browseOn = !pickingActive;
    browseBtn.setAttribute('aria-pressed', browseOn ? 'true' : 'false');
    selectBtn.setAttribute('aria-pressed', browseOn ? 'false' : 'true');
    browseBtn.style.background = browseOn ? COLORS.indigo : '#f0f0f7';
    browseBtn.style.color = browseOn ? '#fff' : COLORS.ink;
    selectBtn.style.background = browseOn ? '#f0f0f7' : COLORS.indigo;
    selectBtn.style.color = browseOn ? COLORS.ink : '#fff';
    modeStatusEl.textContent = browseOn
      ? 'Browse is on. Clicks go to the site.'
      : 'Select is on. Click an element to pick it.';
  }

  function setEditorMode(selecting) {
    const next = !!selecting;
    if (next === pickingActive) {
      paintModeSwitch();
      return;
    }
    pickingActive = next;
    if (pickingActive) {
      if (typeof document.addEventListener === 'function') {
        document.addEventListener('mousemove', onHoverMove, true);
        document.addEventListener('click', onPickClick, true);
      }
      if (document.body && document.body.style) document.body.style.cursor = 'crosshair';
    } else {
      if (typeof document.removeEventListener === 'function') {
        document.removeEventListener('mousemove', onHoverMove, true);
        document.removeEventListener('click', onPickClick, true);
      }
      if (document.body && document.body.style) document.body.style.cursor = '';
      clearHighlight();
    }
    paintModeSwitch();
  }

  function showReplayChoice(opts) {
    if (replayEl) { replayEl.remove(); replayEl = null; }
    closeActionPopup();
    replayEl = document.createElement('div');
    replayEl.id = 'pivit-replay-choice';
    styleReset(replayEl);
    Object.assign(replayEl.style, {
      position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
      zIndex: String(Z), background: '#fff', border: `1px solid ${COLORS.border}`, borderRadius: '12px',
      boxShadow: '0 12px 40px rgba(19,23,35,0.25)', padding: '20px', width: '420px', maxWidth: '92vw',
      color: COLORS.ink, fontSize: '13px',
    });
    document.body.appendChild(replayEl);

    const title = document.createElement('div');
    styleReset(title);
    title.style.fontWeight = '700';
    title.style.fontSize = '15px';
    title.style.marginBottom = '8px';
    title.textContent = opts.title;
    replayEl.appendChild(title);

    const detail = document.createElement('div');
    styleReset(detail);
    Object.assign(detail.style, { fontSize: '13px', lineHeight: '1.45', whiteSpace: 'pre-wrap', marginBottom: '14px' });
    detail.textContent = opts.detail;
    replayEl.appendChild(detail);

    function close() {
      if (replayEl) { replayEl.remove(); replayEl = null; }
    }
    const applyBtn = makeButton('Apply without reloading', COLORS.indigo, () => { close(); opts.onApply(); });
    applyBtn.id = 'pivit-apply-without-reload';
    applyBtn.style.width = '100%';
    applyBtn.style.whiteSpace = 'normal';
    const reloadBtn = makeButton('Reload the page', '#f0f0f7', () => { close(); opts.onReload(); });
    reloadBtn.id = 'pivit-reload-page';
    reloadBtn.style.width = '100%';
    reloadBtn.style.marginTop = '8px';
    reloadBtn.style.color = COLORS.ink;
    reloadBtn.style.whiteSpace = 'normal';
    replayEl.appendChild(applyBtn);
    replayEl.appendChild(reloadBtn);
  }

  function clearHighlight() {
    if (hoveredEl) { hoveredEl.style.outline = ''; hoveredEl.style.outlineOffset = ''; }
    hoveredEl = null;
  }

  function isEditorChrome(node) {
    if (!node) return false;
    if (root && root.contains(node)) return true;
    if (actionPopup && actionPopup.contains(node)) return true;
    if (replayEl && replayEl.contains(node)) return true;
    if (panelEl && panelEl.contains(node)) return true;
    if (scopePanelEl && scopePanelEl.contains(node)) return true;
    return false;
  }

  function onHoverMove(e) {
    if (isEditorChrome(e.target)) return;
    clearHighlight();
    hoveredEl = e.target;
    hoveredEl.style.outline = `2px solid ${COLORS.indigo}`;
    hoveredEl.style.outlineOffset = '1px';
  }

  function onPickClick(e) {
    if (isEditorChrome(e.target)) return; // clicks on the editor pass through normally
    e.preventDefault();
    e.stopPropagation();
    const target = e.target;
    const x = e.clientX;
    const y = e.clientY;
    setEditorMode(false);
    if (!window.PivitRuntime) {
      showActionPopup(target, x, y, getSelector(target), 'element');
      return;
    }
    showScopePanel(target, x, y);
  }

  // --- Quick-actions popup ---

  let selectorCopyTimer = null;

  function closeActionPopup() {
    if (selectorCopyTimer) {
      clearTimeout(selectorCopyTimer);
      selectorCopyTimer = null;
    }
    if (actionPopup) { actionPopup.remove(); actionPopup = null; }
  }

  // CSS.escape, including when the page has no CSS global. A leading digit
  // becomes a hex escape so 2xl:flex is a real class selector.
  function cssEscapeIdent(value) {
    const s = String(value == null ? '' : value);
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(s);
    let out = '';
    for (let i = 0; i < s.length; i += 1) {
      const code = s.charCodeAt(i);
      const ch = s[i];
      if (code === 0) { out += '\uFFFD'; continue; }
      const asHex = (code >= 1 && code <= 0x1f) || code === 0x7f
        || (i === 0 && code >= 0x30 && code <= 0x39)
        || (i === 1 && code >= 0x30 && code <= 0x39 && s.charCodeAt(0) === 0x2d)
        || (i === 0 && s.length === 1 && ch === '-');
      if (asHex) {
        out += '\\' + code.toString(16);
        const next = i + 1 < s.length ? s.charCodeAt(i + 1) : -1;
        const hexNext = (next >= 0x30 && next <= 0x39) || (next >= 0x41 && next <= 0x46) || (next >= 0x61 && next <= 0x66);
        const wsNext = next === 0x9 || next === 0xa || next === 0xc || next === 0xd || next === 0x20;
        if (hexNext || wsNext) out += ' ';
        continue;
      }
      if (code < 0x80 && !/[a-zA-Z0-9_-]/.test(ch)) { out += '\\' + ch; continue; }
      out += ch;
    }
    return out;
  }

  function elementClassNames(el) {
    if (!el) return [];
    let raw = '';
    if (typeof el.className === 'string') raw = el.className;
    else if (el.className && typeof el.className.baseVal === 'string') raw = el.className.baseVal;
    else if (el.getAttribute) raw = el.getAttribute('class') || '';
    return String(raw).trim().split(/\s+/).filter(Boolean);
  }

  function replaceSelectorToken(text, prefix, raw, escaped) {
    if (!raw || raw === escaped) return text;
    const body = String(raw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return String(text).replace(new RegExp(prefix + body + '(?![A-Za-z0-9_-])', 'g'), prefix + escaped);
  }

  function readClipboardIdent(text, i) {
    const start = i;
    while (i < text.length) {
      if (text[i] === '\\') {
        const next = text[i + 1];
        if (next == null || next === '\n' || next === '\r' || next === '\f') return null;
        if (/[0-9a-fA-F]/.test(next)) {
          let j = i + 1;
          let hex = '';
          while (j < text.length && hex.length < 6 && /[0-9a-fA-F]/.test(text[j])) {
            hex += text[j];
            j += 1;
          }
          if (j < text.length && /[ \t\n\r\f]/.test(text[j])) j += 1;
          i = j;
          continue;
        }
        i += 2;
        continue;
      }
      if (!/[A-Za-z0-9_-]/.test(text[i])) break;
      i += 1;
    }
    if (i === start) return null;
    return { raw: text.slice(start, i), i };
  }

  function unescapeCssToken(token) {
    let out = '';
    const source = String(token || '');
    for (let i = 0; i < source.length; i += 1) {
      if (source[i] !== '\\') { out += source[i]; continue; }
      const next = source[i + 1];
      if (next == null || next === '\n' || next === '\r' || next === '\f') break;
      if (/[0-9a-fA-F]/.test(next)) {
        let j = i + 1;
        let hex = '';
        while (j < source.length && hex.length < 6 && /[0-9a-fA-F]/.test(source[j])) {
          hex += source[j];
          j += 1;
        }
        if (j < source.length && /[ \t\n\r\f]/.test(source[j])) j += 1;
        const code = parseInt(hex, 16);
        out += (!code || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) ? '\uFFFD' : String.fromCodePoint(code);
        i = j - 1;
        continue;
      }
      out += next;
      i += 1;
    }
    return out;
  }

  // The menu shows the short selector. Copy the same text with Tailwind
  // characters escaped, so a click goal accepts md:px-8 and w-1/2.
  function selectorForClipboard(selector, el) {
    let text = String(selector || '');
    elementClassNames(el).slice().sort((a, b) => b.length - a.length).forEach((cls) => {
      text = replaceSelectorToken(text, '\\.', cls, cssEscapeIdent(cls));
    });
    if (el && el.id) text = replaceSelectorToken(text, '#', String(el.id), cssEscapeIdent(el.id));
    let out = '';
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if ((ch === '.' || ch === '#') && text[i + 1] !== undefined) {
        const ident = readClipboardIdent(text, i + 1);
        if (ident) {
          out += ch + cssEscapeIdent(unescapeCssToken(ident.raw));
          i = ident.i;
          continue;
        }
      }
      out += ch;
      i += 1;
    }
    return out;
  }

  function fallbackCopy(text) {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '0';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      if (typeof area.select === 'function') area.select();
      const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
      area.remove();
      return !!ok;
    } catch (err) {
      return false;
    }
  }

  function copySelectorText(text) {
    const value = String(text || '');
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return Promise.resolve(navigator.clipboard.writeText(value)).then(() => true).catch(() => fallbackCopy(value));
    }
    return Promise.resolve(fallbackCopy(value));
  }

  function copyIcon() {
    if (typeof document.createElementNS === 'function') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      svg.setAttribute('aria-hidden', 'true');
      const back = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      back.setAttribute('d', 'M8 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z');
      back.setAttribute('fill', 'none');
      back.setAttribute('stroke', 'currentColor');
      back.setAttribute('stroke-width', '2');
      const front = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      front.setAttribute('d', 'M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2');
      front.setAttribute('fill', 'none');
      front.setAttribute('stroke', 'currentColor');
      front.setAttribute('stroke-width', '2');
      svg.appendChild(back);
      svg.appendChild(front);
      return svg;
    }
    const mark = document.createElement('span');
    mark.textContent = 'Copy';
    mark.setAttribute('aria-hidden', 'true');
    return mark;
  }

  function pageQuery(selector) {
    return Array.from(document.querySelectorAll(selector));
  }

  function ensureSimilarStyle() {
    if (document.getElementById('pivit-similar-style')) return;
    const style = document.createElement('style');
    style.id = 'pivit-similar-style';
    style.textContent = '.pivit-similar-hit{outline:2px solid #02DEB5 !important;outline-offset:2px !important;}';
    document.head.appendChild(style);
  }

  function clearSimilarHits() {
    similarHits.forEach((el) => { if (el.classList) el.classList.remove(SIMILAR_CLASS); });
    similarHits = [];
  }

  function closeScopePanel() {
    clearSimilarHits();
    if (scopePanelEl) { scopePanelEl.remove(); scopePanelEl = null; }
  }

  const REPLACE_HTML_WARNING = 'This element has a form or buttons. Replacing its HTML may stop them working. Edit the text instead?';
  const ACCESSIBLE_NAME_WARNING = 'This button or link would have no name that a screen reader can read. Add some words, or keep a label on it.';

  function replaceHtmlWarning(el) {
    try {
      if (window.PivitRuntime && typeof window.PivitRuntime.replaceHtmlWarning === 'function') {
        return window.PivitRuntime.replaceHtmlWarning(el) || '';
      }
    } catch (err) { /* show the same words from this file */ }
    if (!el || !el.tagName) return '';
    const tag = String(el.tagName).toLowerCase();
    if (tag === 'form' || tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a') {
      return REPLACE_HTML_WARNING;
    }
    try {
      if (typeof el.querySelector === 'function' && el.querySelector('form, input, textarea, select, button, a')) {
        return REPLACE_HTML_WARNING;
      }
    } catch (err) { /* no warning if the tree cannot be read */ }
    return '';
  }

  function accessibleNameWarning(el, nextText) {
    try {
      if (window.PivitRuntime && typeof window.PivitRuntime.accessibleNameWarning === 'function') {
        return window.PivitRuntime.accessibleNameWarning(el, nextText) || '';
      }
    } catch (err) { return ''; }
    return '';
  }

  function accessibleNameWarningForHtml(html) {
    try {
      if (window.PivitRuntime && typeof window.PivitRuntime.accessibleNameWarningForHtml === 'function') {
        return window.PivitRuntime.accessibleNameWarningForHtml(html) || '';
      }
    } catch (err) { return ''; }
    if (String(html || '').indexOf(ACCESSIBLE_NAME_WARNING) !== -1) return '';
    return '';
  }

  function writeText(el, value) {
    if (window.PivitRuntime && typeof window.PivitRuntime.writeElementText === 'function') {
      window.PivitRuntime.writeElementText(el, value);
      return;
    }
    if (!el) return;
    const nodes = el.childNodes;
    if (nodes && typeof nodes.length === 'number') {
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i] && nodes[i].nodeType === 1) return;
      }
    } else if (el.children && el.children.length) return;
    el.textContent = value;
  }

  function readText(el) {
    if (!el) return '';
    if (window.PivitRuntime && typeof window.PivitRuntime.readElementText === 'function') {
      try { return window.PivitRuntime.readElementText(el); }
      catch (err) { /* fall through to the whole text */ }
    }
    return typeof el.textContent === 'string' ? el.textContent : '';
  }

  function elementHidden(el) {
    try {
      if (window.PivitRuntime && typeof window.PivitRuntime.isHiddenElement === 'function') {
        return window.PivitRuntime.isHiddenElement(el) === true;
      }
    } catch (err) { /* treat as on screen */ }
    return false;
  }

  function stabilityOf(selector) {
    try {
      if (window.PivitRuntime && typeof window.PivitRuntime.selectorStability === 'function') {
        return window.PivitRuntime.selectorStability(selector) || { unstable: false, kind: '' };
      }
    } catch (err) { /* an unreadable selector is handled by matchesFor */ }
    return { unstable: false, kind: '' };
  }

  function matchesFor(selector) {
    let nodes;
    try { nodes = Array.from(document.querySelectorAll(selector)); }
    catch (e) { return { valid: false, nodes: [], visible: [], hidden: [] }; }
    nodes = nodes.filter((n) => !(root && root.contains(n)) && !(scopePanelEl && scopePanelEl.contains(n)) && !isEditorChrome(n));
    const hidden = [];
    const visible = [];
    nodes.forEach((node) => { (elementHidden(node) ? hidden : visible).push(node); });
    return { valid: true, nodes, visible, hidden };
  }

  function paintSimilarHits(nodes) {
    clearSimilarHits();
    (nodes || []).forEach((el) => {
      if (!el.classList) return;
      el.classList.add(SIMILAR_CLASS);
      similarHits.push(el);
    });
  }

  function affectLabel(n) {
    const count = Number(n) || 0;
    return count === 1 ? 'This change affects 1 element.' : `This change affects ${count} elements.`;
  }

  function hiddenCopyLabel(n) {
    return n === 1
      ? '1 more copy is hidden on this screen size.'
      : `${n} more copies are hidden on this screen size.`;
  }

  const STABILITY_WARNING = {
    positional: POSITION_WARNING,
    long: 'This follows a long path through the page. A small layout change can point it at the wrong thing.',
    generated: "This uses an automatic name from the site's code. That name can change, and then the edit would miss.",
  };

  function levelWord(node) {
    const tag = String(node && node.tagName || '').toLowerCase();
    if (tag === 'svg' || tag === 'img' || tag === 'i' || tag === 'use' || tag === 'path' || tag === 'circle' || tag === 'polygon') return 'Icon';
    const cls = typeof node.className === 'string' ? node.className : '';
    if (/(^|\s)icon(\s|$)/i.test(cls)) return 'Icon';
    const words = {
      a: 'Link', button: 'Button',
      h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading',
      p: 'Text', span: 'Text', label: 'Text', li: 'List item', ul: 'List', ol: 'List',
      article: 'Card', section: 'Section', nav: 'Menu', form: 'Form', figure: 'Figure',
      picture: 'Image', div: 'Box',
    };
    return words[tag] || 'Element';
  }

  function levelChain(node) {
    const chain = [];
    let current = node;
    while (current && current.nodeType === 1 && chain.length < 6) {
      const tag = String(current.tagName || '').toUpperCase();
      if (tag === 'BODY' || tag === 'HTML') break;
      if (isEditorChrome(current)) break;
      chain.push(current);
      current = current.parentElement;
    }
    return chain;
  }

  // After a pick: highlight every match, then choose one element or all of them.
  // The count follows that choice, including a hand-edited selector.
  function showScopePanel(el, x, y) {
    closeActionPopup();
    closeScopePanel();
    ensureSimilarStyle();
    const unique = getSelector(el);
    const suggested = window.PivitRuntime.generaliseSelector(el, pageQuery);
    let includeHidden = true;

    scopePanelEl = document.createElement('div');
    styleReset(scopePanelEl);
    // Docked to the top-left so the highlighted matches stay visible behind it.
    Object.assign(scopePanelEl.style, {
      position: 'fixed', top: '16px', left: '16px',
      zIndex: String(Z), background: '#fff', border: `1px solid ${COLORS.border}`, borderRadius: '12px',
      boxShadow: '0 12px 40px rgba(19,23,35,0.25)', padding: '20px', width: '460px', maxWidth: '92vw',
      maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', color: COLORS.ink, fontSize: '16px', lineHeight: '1.45',
    });
    ['keydown', 'keyup', 'keypress'].forEach((evt) => scopePanelEl.addEventListener(evt, (e) => e.stopPropagation()));
    document.body.appendChild(scopePanelEl);

    const title = document.createElement('div');
    styleReset(title);
    title.style.fontWeight = '700';
    title.style.fontSize = '22px';
    title.textContent = 'Which elements should this change?';
    scopePanelEl.appendChild(title);

    const chain = levelChain(el);
    if (chain.length > 1) {
      const levelIntro = document.createElement('div');
      styleReset(levelIntro);
      Object.assign(levelIntro.style, { fontSize: '16px', marginTop: '10px', lineHeight: '1.45' });
      levelIntro.textContent = 'You clicked inside another element. Choose the level to change.';
      scopePanelEl.appendChild(levelIntro);

      const crumbs = document.createElement('div');
      styleReset(crumbs);
      crumbs.id = 'pivit-level-crumbs';
      Object.assign(crumbs.style, { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', marginTop: '10px' });
      const outerFirst = chain.slice().reverse();
      outerFirst.forEach((node, index) => {
        if (index) {
          const sep = document.createElement('span');
          styleReset(sep);
          sep.textContent = '›';
          sep.style.color = '#6b6f83';
          crumbs.appendChild(sep);
        }
        const crumb = makeButton(levelWord(node), node === el ? COLORS.indigo : '#f4f5fb', () => {
          if (node !== el) showScopePanel(node, x, y);
        });
        crumb.type = 'button';
        crumb.style.fontSize = '15px';
        crumb.style.padding = '8px 12px';
        crumb.style.marginTop = '0';
        if (node !== el) crumb.style.color = COLORS.ink;
        crumb.setAttribute('data-level', levelWord(node));
        crumbs.appendChild(crumb);
      });
      scopePanelEl.appendChild(crumbs);

      const parentBtn = makeButton('Select parent', '#f4f5fb', () => showScopePanel(chain[1], x, y));
      parentBtn.type = 'button';
      parentBtn.id = 'pivit-select-parent';
      parentBtn.style.color = COLORS.ink;
      parentBtn.style.fontSize = '17px';
      parentBtn.style.padding = '12px 16px';
      parentBtn.style.marginTop = '10px';
      parentBtn.style.width = '100%';
      scopePanelEl.appendChild(parentBtn);
    }

    const intro = document.createElement('div');
    styleReset(intro);
    Object.assign(intro.style, { fontSize: '16px', marginTop: '12px', lineHeight: '1.45' });
    const selectorIsPositional = window.PivitRuntime
      && typeof window.PivitRuntime.isPositionalSelector === 'function'
      && window.PivitRuntime.isPositionalSelector(suggested);
    intro.textContent = selectorIsPositional
      ? 'All similar changes every match. Just this one follows where the element sits on the page, so read the note before you choose.'
      : 'All similar changes every match. Just this one changes only the element you picked.';
    scopePanelEl.appendChild(intro);

    const label = document.createElement('div');
    styleReset(label);
    Object.assign(label.style, { fontSize: '15px', fontWeight: '600', marginTop: '14px', marginBottom: '4px' });
    label.textContent = 'How pivitlab finds it';
    scopePanelEl.appendChild(label);

    const input = document.createElement('input');
    styleReset(input);
    Object.assign(input.style, {
      display: 'block', width: '100%', padding: '10px', border: `1px solid ${COLORS.border}`, borderRadius: '8px',
      fontFamily: 'Menlo, Consolas, monospace', fontSize: '12px', color: COLORS.ink, background: '#fff',
    });
    input.id = 'pivit-similar-selector';
    input.setAttribute('spellcheck', 'false');
    input.value = suggested;
    scopePanelEl.appendChild(input);

    const count = document.createElement('div');
    styleReset(count);
    Object.assign(count.style, { fontSize: '26px', fontWeight: '700', color: COLORS.indigo, marginTop: '14px', lineHeight: '1.3' });
    count.id = 'pivit-similar-count';
    scopePanelEl.appendChild(count);

    const hiddenNote = document.createElement('div');
    styleReset(hiddenNote);
    hiddenNote.id = 'pivit-hidden-note';
    Object.assign(hiddenNote.style, {
      display: 'none', fontSize: '18px', fontWeight: '650', lineHeight: '1.4', color: '#24324a',
      background: '#eef3fb', borderRadius: '8px', padding: '12px 14px', marginTop: '10px',
    });
    scopePanelEl.appendChild(hiddenNote);

    const hiddenRow = document.createElement('div');
    styleReset(hiddenRow);
    hiddenRow.id = 'pivit-hidden-choice';
    Object.assign(hiddenRow.style, { display: 'none', flexDirection: 'column', gap: '8px', marginTop: '8px' });
    scopePanelEl.appendChild(hiddenRow);

    const note = document.createElement('div');
    styleReset(note);
    Object.assign(note.style, { fontSize: '16px', color: '#6b6f83', marginTop: '8px', lineHeight: '1.45', minHeight: '18px' });
    note.id = 'pivit-similar-note';
    scopePanelEl.appendChild(note);

    let steadierValue = '';
    const steadierBtn = makeButton('Use this steadier choice', COLORS.indigo, () => {
      if (!steadierValue) return;
      input.value = steadierValue;
      refresh();
    });
    steadierBtn.type = 'button';
    steadierBtn.id = 'pivit-steadier';
    steadierBtn.style.display = 'none';
    steadierBtn.style.width = '100%';
    steadierBtn.style.fontSize = '17px';
    steadierBtn.style.padding = '12px 16px';
    steadierBtn.style.marginTop = '8px';
    steadierBtn.style.whiteSpace = 'normal';
    scopePanelEl.appendChild(steadierBtn);

    function paintWarn(message, tone) {
      note.textContent = message;
      note.style.fontWeight = '650';
      note.style.fontSize = '16px';
      note.style.padding = '12px 14px';
      note.style.borderRadius = '8px';
      if (tone === 'bad') {
        note.style.color = COLORS.danger;
        note.style.background = 'transparent';
        note.style.padding = '0';
      } else if (tone === 'later') {
        note.style.color = '#24324a';
        note.style.background = '#eef3fb';
      } else {
        note.style.color = '#6a4b12';
        note.style.background = '#fff4e5';
      }
    }

    function quietNote(message) {
      note.textContent = message;
      note.style.fontWeight = '400';
      note.style.fontSize = '16px';
      note.style.padding = '0';
      note.style.borderRadius = '0';
      note.style.background = 'transparent';
      note.style.color = '#6b6f83';
    }

    function betterChoice(selector) {
      try {
        if (!window.PivitRuntime || typeof window.PivitRuntime.steadierSelector !== 'function') return '';
        const better = window.PivitRuntime.steadierSelector(el, pageQuery);
        if (!better || better === selector) return '';
        if (stabilityOf(better).unstable) return '';
        return better;
      } catch (err) { return ''; }
    }

    function selectorForAll(found) {
      const raw = input.value.trim();
      if (!found || !found.valid) return '';
      if (includeHidden || !found.hidden.length) return raw;
      if (!found.visible.length) return '';
      const parts = [];
      found.visible.forEach((node) => {
        let sel = '';
        try { sel = getSelector(node); } catch (err) { sel = ''; }
        if (sel && parts.indexOf(sel) === -1) parts.push(sel);
      });
      return parts.join(', ');
    }

    function paintHiddenChoice(included) {
      includeBtn.style.background = included ? COLORS.indigo : '#f4f5fb';
      includeBtn.style.color = included ? '#fff' : COLORS.ink;
      leaveBtn.style.background = included ? '#f4f5fb' : COLORS.indigo;
      leaveBtn.style.color = included ? COLORS.ink : '#fff';
      includeBtn.setAttribute('aria-pressed', included ? 'true' : 'false');
      leaveBtn.setAttribute('aria-pressed', included ? 'false' : 'true');
    }

    function refresh() {
      const raw = input.value.trim();
      const found = matchesFor(raw);
      const stability = stabilityOf(raw);
      note.style.padding = '0';
      note.style.borderRadius = '0';
      note.style.background = 'transparent';
      note.style.fontWeight = '400';
      note.style.fontSize = '16px';
      steadierBtn.style.display = 'none';
      steadierValue = '';
      const uniqueStability = stabilityOf(unique);
      if (justNote) {
        const sameWarning = stability.unstable && stability.kind === uniqueStability.kind;
        justNote.hidden = !uniqueStability.unstable || sameWarning;
        if (!justNote.hidden) {
          let message = STABILITY_WARNING[uniqueStability.kind] || POSITION_WARNING;
          const better = betterChoice(unique);
          if (better) message += ' A steadier choice is ' + better + '.';
          justNote.textContent = message;
        }
      }
      if (!found.valid) {
        clearSimilarHits();
        count.textContent = 'That is not a valid selector.';
        count.style.color = COLORS.danger;
        paintWarn('Check the brackets and colons, then try again.', 'bad');
        hiddenNote.style.display = 'none';
        hiddenRow.style.display = 'none';
        applyAllBtn.disabled = true;
        applyAllBtn.style.opacity = '0.45';
        return;
      }
      paintSimilarHits(found.nodes);
      const leavingHidden = !includeHidden && found.hidden.length > 0;
      const scopeCount = leavingHidden ? found.visible.length : found.nodes.length;
      count.textContent = affectLabel(scopeCount);
      count.style.color = COLORS.indigo;
      if (found.hidden.length) {
        hiddenNote.style.display = 'block';
        hiddenNote.textContent = hiddenCopyLabel(found.hidden.length);
        hiddenRow.style.display = 'flex';
        paintHiddenChoice(includeHidden);
      } else {
        hiddenNote.style.display = 'none';
        hiddenRow.style.display = 'none';
      }
      const chosen = selectorForAll(found);
      applyAllBtn.disabled = !chosen;
      applyAllBtn.style.opacity = chosen ? '1' : '0.45';
      const fieldPositional = stability.kind === 'positional' || stability.kind === 'long'
        || (window.PivitRuntime && typeof window.PivitRuntime.isPositionalSelector === 'function' && window.PivitRuntime.isPositionalSelector(raw));
      if (fieldPositional && found.nodes.length === 0) {
        paintWarn(WRONG_WARNING, 'warn');
      } else if (found.nodes.length === 0) {
        paintWarn(LATER_WARNING, 'later');
      } else if (stability.unstable) {
        let message = STABILITY_WARNING[stability.kind] || POSITION_WARNING;
        const better = betterChoice(raw);
        if (better) {
          message += ' A steadier choice is ' + better + '.';
          steadierValue = better;
          steadierBtn.style.display = 'block';
        }
        paintWarn(message, 'warn');
      } else if (found.nodes.length > 25) {
        quietNote('That is a lot of elements. Narrow it if some of them should stay as they are. Every match is highlighted.');
      } else {
        quietNote('Every match is highlighted on the page.');
      }
    }

    const row = document.createElement('div');
    styleReset(row);
    Object.assign(row.style, { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '16px' });

    const includeBtn = makeButton('Include the hidden copies', COLORS.indigo, () => {
      includeHidden = true;
      refresh();
    });
    includeBtn.type = 'button';
    includeBtn.id = 'pivit-include-hidden';
    includeBtn.style.width = '100%';
    includeBtn.style.fontSize = '17px';
    includeBtn.style.padding = '12px 16px';
    includeBtn.style.whiteSpace = 'normal';
    const leaveBtn = makeButton('Leave the hidden copies', '#f4f5fb', () => {
      includeHidden = false;
      refresh();
    });
    leaveBtn.type = 'button';
    leaveBtn.id = 'pivit-skip-hidden';
    leaveBtn.style.width = '100%';
    leaveBtn.style.color = COLORS.ink;
    leaveBtn.style.fontSize = '17px';
    leaveBtn.style.padding = '12px 16px';
    leaveBtn.style.whiteSpace = 'normal';
    hiddenRow.appendChild(includeBtn);
    hiddenRow.appendChild(leaveBtn);

    const applyAllBtn = makeButton('All similar', COLORS.indigo, () => {
      const found = matchesFor(input.value.trim());
      const selector = selectorForAll(found);
      if (!found.valid || !selector) return;
      closeScopePanel();
      showActionPopup(el, x, y, selector, found.nodes.length > 1 ? 'similar' : 'element');
    });
    applyAllBtn.id = 'pivit-similar-apply';
    applyAllBtn.style.width = '100%';
    applyAllBtn.style.fontSize = '17px';
    applyAllBtn.style.padding = '14px 16px';
    applyAllBtn.style.whiteSpace = 'normal';

    const justBtn = makeButton('Just this one', '#f0f0f7', () => {
      if (!unique) return;
      closeScopePanel();
      showActionPopup(el, x, y, unique, 'element');
    });
    justBtn.id = 'pivit-similar-one';
    justBtn.style.width = '100%';
    justBtn.style.color = COLORS.ink;
    justBtn.style.fontSize = '17px';
    justBtn.style.padding = '14px 16px';
    justBtn.style.whiteSpace = 'normal';
    const uniqueStability = stabilityOf(unique);
    let justNote = null;
    if (uniqueStability.unstable) {
      justNote = document.createElement('div');
      styleReset(justNote);
      justNote.id = 'pivit-positional-warning';
      Object.assign(justNote.style, {
        fontSize: '16px', fontWeight: '650', lineHeight: '1.45', color: '#6a4b12',
        background: '#fff4e5', borderRadius: '8px', padding: '12px 14px',
      });
      justNote.textContent = STABILITY_WARNING[uniqueStability.kind] || POSITION_WARNING;
    }

    const cancelBtn = makeButton('Cancel', '#f0f0f7', () => closeScopePanel());
    cancelBtn.type = 'button';
    cancelBtn.style.width = '100%';
    cancelBtn.style.color = '#6b6f83';
    cancelBtn.style.fontSize = '16px';

    row.appendChild(applyAllBtn);
    row.appendChild(justBtn);
    if (justNote) row.appendChild(justNote);
    row.appendChild(cancelBtn);
    scopePanelEl.appendChild(row);

    input.addEventListener('input', refresh);
    refresh();
    input.focus();
  }

  function bannerHex(value) {
    const raw = String(value == null ? '' : value).trim();
    const match = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(raw);
    if (!match) return '';
    const hex = match[1].toLowerCase();
    return hex.length === 3 ? '#' + hex.split('').map((ch) => ch + ch).join('') : '#' + hex;
  }

  function bannerLink(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    if (window.PivitRuntime && typeof window.PivitRuntime.bannerHref === 'function') {
      return window.PivitRuntime.bannerHref(raw);
    }
    if (raw.charAt(0) === '/' && raw.charAt(1) !== '/' && raw.charAt(1) !== '\\') return raw;
    if (raw.charAt(0) === '#' || raw.charAt(0) === '?') return raw;
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
    } catch (err) { /* not a URL */ }
    return '';
  }

  function toDatetimeLocal(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => (n < 10 ? '0' : '') + n;
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
      + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function bannerFromForm(input) {
    const text = String(input.text || '').replace(/\s+/g, ' ').trim();
    if (!text) return { error: 'Enter the banner text.' };
    if (text.length > 180) return { error: 'Keep the banner text to 180 characters or fewer.' };
    const countdown = input.countdown === 'midnight' || input.countdown === 'fixed' ? input.countdown : 'none';
    const background = bannerHex(input.background);
    const color = bannerHex(input.color);
    if (!background || !color) return { error: 'Use a colour like #111111.' };
    const position = input.position === 'bottom' ? 'bottom' : 'top';
    const sticky = !!input.sticky;
    const hrefRaw = String(input.href || '').trim();
    let href = '';
    if (hrefRaw) {
      href = bannerLink(hrefRaw);
      if (!href) return { error: 'Use a full https:// link, or a path starting with /.' };
    }
    const change = {
      type: 'banner',
      text,
      countdown,
      background,
      color,
      position,
      sticky,
    };
    if (countdown === 'fixed') {
      const rawEnd = String(input.end || '').trim();
      const parsed = Date.parse(rawEnd);
      if (!rawEnd || Number.isNaN(parsed)) return { error: 'Choose the end time.' };
      change.end = new Date(parsed).toISOString();
    }
    if (href) change.href = href;
    return { change };
  }

  function bannerFormValues(change) {
    const current = change || {};
    return {
      text: typeof current.text === 'string' ? current.text : '',
      countdown: current.countdown === 'midnight' || current.countdown === 'fixed' ? current.countdown : 'none',
      end: current.end ? toDatetimeLocal(current.end) : '',
      background: bannerHex(current.background) || '#131723',
      color: bannerHex(current.color) || '#ffffff',
      position: current.position === 'bottom' ? 'bottom' : 'top',
      sticky: current.sticky !== false,
      href: typeof current.href === 'string' ? current.href : '',
    };
  }

  function sameBanner(left, right) {
    return canon(left || null) === canon(right || null);
  }

  // One banner for this variant. A second apply replaces the first, so the
  // page never stores two bars that would fight over the single rendered one.
  function writeBanner(change) {
    const indexes = [];
    allChanges.forEach((item, i) => { if (item && item.type === 'banner') indexes.push(i); });
    if (!indexes.length) {
      recordAndApply(change);
      return;
    }
    const insertAt = indexes[0];
    const without = allChanges.filter((item) => !item || item.type !== 'banner');
    without.splice(insertAt, 0, change);
    allChanges = without;
    noteEdit();
    finishExistingEdit();
  }

  function openBannerPanel(pinnedIdx) {
    const idx = pinnedIdx != null && allChanges[pinnedIdx] && allChanges[pinnedIdx].type === 'banner'
      ? pinnedIdx
      : bannerChangeIndex();
    const editing = idx !== -1;
    const current = editing ? allChanges[idx] : null;
    const start = bannerFormValues(current);

    closeActionPopup();
    if (panelEl) panelEl.remove();
    panelEl = document.createElement('div');
    panelEl.id = 'pivit-banner-panel';
    styleReset(panelEl);
    Object.assign(panelEl.style, {
      position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
      zIndex: String(Z), background: '#fff', border: `1px solid ${COLORS.border}`, borderRadius: '12px',
      boxShadow: '0 12px 40px rgba(19,23,35,0.25)', padding: '20px', width: '380px', maxWidth: '92vw',
      maxHeight: '90vh', overflowY: 'auto', color: COLORS.ink, fontSize: '13px',
    });
    ['keydown', 'keyup', 'keypress'].forEach((evt) => panelEl.addEventListener(evt, (e) => e.stopPropagation()));
    document.body.appendChild(panelEl);

    const title = document.createElement('div');
    styleReset(title);
    title.style.fontWeight = '700';
    title.style.fontSize = '14px';
    title.textContent = editing ? 'Edit banner' : 'Insert banner';
    panelEl.appendChild(title);

    const sub = document.createElement('div');
    styleReset(sub);
    Object.assign(sub.style, { fontSize: '12px', color: '#6b6f83', marginTop: '4px', lineHeight: '1.4' });
    sub.textContent = 'Shown on this variant only. "Sale ends in" with UK midnight daily is a sale banner. No code needed.';
    panelEl.appendChild(sub);

    function addLabel(text, htmlFor) {
      const label = document.createElement('label');
      styleReset(label);
      label.textContent = text;
      label.htmlFor = htmlFor;
      label.setAttribute('for', htmlFor);
      Object.assign(label.style, { display: 'block', fontWeight: '650', marginTop: '12px', marginBottom: '4px' });
      panelEl.appendChild(label);
      return label;
    }

    function addHint(text, id) {
      const hint = document.createElement('div');
      styleReset(hint);
      if (id) hint.id = id;
      Object.assign(hint.style, { fontSize: '11px', color: '#6b6f83', marginTop: '4px', lineHeight: '1.4' });
      hint.textContent = text;
      panelEl.appendChild(hint);
      return hint;
    }

    function lineBox(id, value, placeholder) {
      const input = document.createElement('input');
      styleReset(input);
      input.id = id;
      input.type = 'text';
      input.value = value || '';
      input.placeholder = placeholder || '';
      input.setAttribute('spellcheck', 'false');
      Object.assign(input.style, {
        display: 'block', width: '100%', padding: '8px 10px', border: `1px solid ${COLORS.border}`,
        borderRadius: '8px', fontSize: '13px', color: COLORS.ink, background: '#fff',
      });
      panelEl.appendChild(input);
      return input;
    }

    addLabel('Banner text', 'pivit-banner-text');
    const textInput = lineBox('pivit-banner-text', start.text, 'Sale ends in');

    addLabel('Countdown', 'pivit-banner-countdown');
    const countdown = document.createElement('select');
    styleReset(countdown);
    countdown.id = 'pivit-banner-countdown';
    Object.assign(countdown.style, {
      display: 'block', width: '100%', padding: '8px 10px', border: `1px solid ${COLORS.border}`,
      borderRadius: '8px', fontSize: '13px', color: COLORS.ink, background: '#fff',
    });
    [
      ['none', 'None'],
      ['midnight', 'UK midnight daily'],
      ['fixed', 'Fixed end time'],
    ].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      countdown.appendChild(option);
    });
    countdown.value = start.countdown;
    panelEl.appendChild(countdown);
    const countdownHint = addHint('', 'pivit-banner-countdown-hint');

    const endRow = document.createElement('div');
    styleReset(endRow);
    endRow.id = 'pivit-banner-end-row';
    panelEl.appendChild(endRow);
    const endLabel = document.createElement('label');
    styleReset(endLabel);
    endLabel.textContent = 'End time';
    endLabel.htmlFor = 'pivit-banner-end';
    endLabel.setAttribute('for', 'pivit-banner-end');
    Object.assign(endLabel.style, { display: 'block', fontWeight: '650', marginTop: '12px', marginBottom: '4px' });
    endRow.appendChild(endLabel);
    const endInput = document.createElement('input');
    styleReset(endInput);
    endInput.id = 'pivit-banner-end';
    endInput.type = 'datetime-local';
    endInput.value = start.end;
    Object.assign(endInput.style, {
      display: 'block', width: '100%', padding: '8px 10px', border: `1px solid ${COLORS.border}`,
      borderRadius: '8px', fontSize: '13px', color: COLORS.ink, background: '#fff',
    });
    endRow.appendChild(endInput);
    const endHint = document.createElement('div');
    styleReset(endHint);
    Object.assign(endHint.style, { fontSize: '11px', color: '#6b6f83', marginTop: '4px', lineHeight: '1.4' });
    endHint.textContent = 'The countdown ends at this moment.';
    endRow.appendChild(endHint);

    function syncCountdown() {
      const mode = countdown.value;
      endRow.style.display = mode === 'fixed' ? 'block' : 'none';
      if (mode === 'midnight') {
        countdownHint.textContent = 'Counts down to midnight in the UK (Europe/London). Midnight stays at midnight when the clocks change.';
      } else if (mode === 'fixed') {
        countdownHint.textContent = 'Counts down to the time you set.';
      } else {
        countdownHint.textContent = 'No countdown. The banner shows the text only.';
      }
    }
    countdown.addEventListener('change', syncCountdown);
    syncCountdown();

    const colourRow = document.createElement('div');
    styleReset(colourRow);
    Object.assign(colourRow.style, { display: 'flex', gap: '12px', marginTop: '12px' });
    panelEl.appendChild(colourRow);

    function colourField(id, label, value) {
      const wrap = document.createElement('div');
      styleReset(wrap);
      wrap.style.flex = '1';
      const lab = document.createElement('label');
      styleReset(lab);
      lab.textContent = label;
      lab.htmlFor = id;
      lab.setAttribute('for', id);
      Object.assign(lab.style, { display: 'block', fontWeight: '650', marginBottom: '4px' });
      const input = document.createElement('input');
      styleReset(input);
      input.id = id;
      input.type = 'color';
      input.value = value;
      Object.assign(input.style, {
        display: 'block', width: '100%', height: '36px', padding: '2px', border: `1px solid ${COLORS.border}`,
        borderRadius: '8px', background: '#fff',
      });
      wrap.appendChild(lab);
      wrap.appendChild(input);
      colourRow.appendChild(wrap);
      return input;
    }
    const backgroundInput = colourField('pivit-banner-background', 'Background colour', start.background);
    const colorInput = colourField('pivit-banner-color', 'Text colour', start.color);

    addLabel('Position', 'pivit-banner-position');
    const position = document.createElement('select');
    styleReset(position);
    position.id = 'pivit-banner-position';
    Object.assign(position.style, {
      display: 'block', width: '100%', padding: '8px 10px', border: `1px solid ${COLORS.border}`,
      borderRadius: '8px', fontSize: '13px', color: COLORS.ink, background: '#fff',
    });
    [['top', 'Top'], ['bottom', 'Bottom']].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      position.appendChild(option);
    });
    position.value = start.position;
    panelEl.appendChild(position);

    const stickyLabel = document.createElement('label');
    styleReset(stickyLabel);
    Object.assign(stickyLabel.style, { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', fontWeight: '650' });
    const sticky = document.createElement('input');
    sticky.id = 'pivit-banner-sticky';
    sticky.type = 'checkbox';
    sticky.checked = start.sticky;
    Object.assign(sticky.style, { width: '16px', height: '16px', margin: '0' });
    const stickyText = document.createElement('span');
    styleReset(stickyText);
    stickyText.textContent = 'Sticky';
    stickyLabel.appendChild(sticky);
    stickyLabel.appendChild(stickyText);
    panelEl.appendChild(stickyLabel);
    addHint('Keeps the banner on screen while the page scrolls. Turn this off and it scrolls away with the page.');

    addLabel('Link (optional)', 'pivit-banner-href');
    const hrefInput = lineBox('pivit-banner-href', start.href, 'https://example.co.uk/sale');
    addHint('Optional. Use a full https:// link, or a path on this site such as /pricing.');

    const errEl = document.createElement('div');
    styleReset(errEl);
    errEl.id = 'pivit-banner-error';
    Object.assign(errEl.style, { color: COLORS.danger, fontSize: '12px', marginTop: '8px', lineHeight: '1.4' });
    panelEl.appendChild(errEl);

    const row = document.createElement('div');
    styleReset(row);
    Object.assign(row.style, { display: 'flex', gap: '8px', marginTop: '12px' });
    function doApply() {
      const built = bannerFromForm({
        text: textInput.value,
        countdown: countdown.value,
        end: endInput.value,
        background: backgroundInput.value,
        color: colorInput.value,
        position: position.value,
        sticky: sticky.checked,
        href: hrefInput.value,
      });
      if (built.error) { errEl.textContent = built.error; return; }
      const previous = editing ? bannerFromForm(bannerFormValues(current)) : null;
      if (editing && previous && previous.change && sameBanner(built.change, previous.change)) {
        errEl.textContent = 'Nothing changed yet.';
        return;
      }
      writeBanner(built.change);
      if (panelEl) { panelEl.remove(); panelEl = null; }
    }
    const applyBtn = makeButton(editing ? 'Save change' : 'Apply', COLORS.indigo, doApply);
    applyBtn.style.flex = '1';
    const cancelBtn = makeButton('Cancel', '#f0f0f7', () => { if (panelEl) { panelEl.remove(); panelEl = null; } });
    cancelBtn.style.flex = '1';
    cancelBtn.style.color = COLORS.ink;
    row.appendChild(applyBtn);
    row.appendChild(cancelBtn);
    panelEl.appendChild(row);
    textInput.focus();
  }

  // Free-form CSS for this variant only. Stored as a stylesheet change with
  // an empty selector — the snippet already injects that while the variant
  // is active, and leaves every other variant alone.
  function openCustomCssPanel() {
    const idx = variantStylesheetIndex();
    const existing = idx === -1 ? '' : (allChanges[idx].value || '');
    showEditorPanel({
      title: 'Custom CSS',
      subtitle: 'This variant only',
      fields: [{
        key: 'css',
        label: 'CSS',
        value: existing,
        hint: 'Free-form CSS, injected only while this variant is active. It does not apply to the other variants. Use !important to override the site, including colours set on the element itself. Clear the box and apply to remove it.',
      }],
      applyLabel: idx === -1 ? 'Apply' : 'Save change',
      onApply: (v) => {
        const css = v.css.trim();
        if (idx === -1) {
          if (!css) return { error: 'Add some CSS, or cancel.' };
          recordAndApply({ type: 'stylesheet', selector: '', value: css });
          return;
        }
        if (!css) {
          allChanges.splice(idx, 1);
          noteEdit();
          finishExistingEdit();
          return;
        }
        if (css === String(allChanges[idx].value || '').trim()) return { error: 'Nothing changed yet.' };
        allChanges[idx] = { ...allChanges[idx], type: 'stylesheet', selector: '', value: css };
        noteEdit();
        finishExistingEdit();
      },
    });
  }

  function openDeleteConfirm(el, selector) {
    closeActionPopup();
    closeScopePanel();
    if (panelEl) panelEl.remove();
    const label = elementLabel(el);
    const already = allChanges.some((change) => change && change.type === 'delete' && change.selector === selector);
    const missing = selectorMissing(selector);

    panelEl = document.createElement('div');
    panelEl.id = 'pivit-delete-confirm';
    panelEl.setAttribute('role', 'dialog');
    styleReset(panelEl);
    Object.assign(panelEl.style, {
      position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
      zIndex: String(Z), background: '#fff', border: `1px solid ${COLORS.border}`, borderRadius: '12px',
      boxShadow: '0 12px 40px rgba(19,23,35,0.25)', padding: '20px', width: '420px', maxWidth: '92vw',
      color: COLORS.ink, fontSize: '13px',
    });
    ['keydown', 'keyup', 'keypress'].forEach((evt) => panelEl.addEventListener(evt, (e) => e.stopPropagation()));
    document.body.appendChild(panelEl);

    const title = document.createElement('div');
    styleReset(title);
    title.style.fontWeight = '700';
    title.style.fontSize = '15px';
    title.style.marginBottom = '8px';
    title.textContent = 'Delete element';
    panelEl.appendChild(title);

    const detail = document.createElement('div');
    styleReset(detail);
    Object.assign(detail.style, { fontSize: '13px', lineHeight: '1.45', marginBottom: '14px' });
    if (already) {
      detail.textContent = 'This element is already deleted on this variant. Undo it from the changes list if you want it back.';
    } else if (missing) {
      detail.textContent = `This hides "${label}" on this variant when it appears. You can undo it from the changes list during this editing session.`;
    } else {
      detail.textContent = `This hides "${label}" on this variant. Visitors will not see it. You can undo it from the changes list during this editing session.`;
    }
    panelEl.appendChild(detail);

    function close() {
      if (panelEl) { panelEl.remove(); panelEl = null; }
    }
    if (!already) {
      const yes = makeButton('Delete element', COLORS.danger, () => {
        close();
        recordAndApply({ selector, type: 'delete', label });
      });
      yes.id = 'pivit-delete-confirm-yes';
      yes.style.width = '100%';
      yes.style.whiteSpace = 'normal';
      panelEl.appendChild(yes);
    }
    const no = makeButton('Cancel', '#f0f0f7', close);
    no.id = 'pivit-delete-confirm-no';
    no.style.width = '100%';
    no.style.marginTop = '8px';
    no.style.color = COLORS.ink;
    panelEl.appendChild(no);
  }

  function showActionPopup(el, x, y, selector, scope) {
    closeActionPopup();
    closeScopePanel();
    selector = selector || getSelector(el);

    actionPopup = document.createElement('div');
    styleReset(actionPopup);
    Object.assign(actionPopup.style, {
      position: 'fixed', left: Math.min(x, window.innerWidth - 320) + 'px', top: Math.min(y, window.innerHeight - 430) + 'px',
      zIndex: String(Z), background: '#fff', border: `1px solid ${COLORS.border}`, borderRadius: '10px',
      boxShadow: '0 8px 28px rgba(19,23,35,0.2)', padding: '8px', width: '300px', fontSize: '13px',
    });
    document.body.appendChild(actionPopup);

    const shown = selectorForClipboard(selector, el);
    const copyTip = 'Copy this selector to use in a click goal';
    const row = document.createElement('div');
    styleReset(row);
    Object.assign(row.style, { display: 'flex', alignItems: 'flex-start', gap: '6px', margin: '2px 2px 8px' });

    const chip = document.createElement('button');
    styleReset(chip);
    chip.type = 'button';
    chip.id = 'pivit-selector-chip';
    chip.title = copyTip;
    chip.textContent = shown;
    Object.assign(chip.style, {
      flex: '1 1 auto', minWidth: '0', textAlign: 'left', cursor: 'pointer',
      fontFamily: 'Menlo, Consolas, monospace', fontSize: '13px', fontWeight: '650', lineHeight: '1.4',
      color: '#241b4a', background: '#f3f0ff', border: '1px solid #d9d0fb', borderRadius: '8px',
      padding: '8px 10px', wordBreak: 'break-all',
    });

    const copyBtn = document.createElement('button');
    styleReset(copyBtn);
    copyBtn.type = 'button';
    copyBtn.id = 'pivit-copy-selector';
    copyBtn.title = copyTip;
    Object.assign(copyBtn.style, {
      flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center',
      width: '34px', height: '34px', padding: '0', cursor: 'pointer', color: '#2c215f',
      background: '#f3f0ff', border: '1px solid #d9d0fb', borderRadius: '8px',
      fontFamily: '-apple-system, "Segoe UI", Roboto, sans-serif', fontSize: '12px', fontWeight: '700',
    });

    function paintCopyButton(copied) {
      copyBtn.textContent = '';
      copyBtn.setAttribute('aria-label', copied ? 'Copied' : 'Copy selector');
      if (copied) {
        copyBtn.textContent = 'Copied';
        copyBtn.style.width = 'auto';
        copyBtn.style.padding = '0 8px';
        return;
      }
      copyBtn.style.width = '34px';
      copyBtn.style.padding = '0';
      copyBtn.appendChild(copyIcon());
    }

    function rememberCopied() {
      paintCopyButton(true);
      if (selectorCopyTimer) clearTimeout(selectorCopyTimer);
      selectorCopyTimer = setTimeout(() => {
        selectorCopyTimer = null;
        if (copyBtn.isConnected !== false) paintCopyButton(false);
      }, 1500);
    }

    function onCopy(event) {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      copySelectorText(shown).then((ok) => { if (ok) rememberCopied(); });
    }

    chip.addEventListener('click', onCopy);
    copyBtn.addEventListener('click', onCopy);
    paintCopyButton(false);
    row.appendChild(chip);
    row.appendChild(copyBtn);
    actionPopup.appendChild(row);

    const popupPositional = window.PivitRuntime
      && typeof window.PivitRuntime.isPositionalSelector === 'function'
      && window.PivitRuntime.isPositionalSelector(selector);
    if (selectorMissing(selector) || popupPositional) {
      const warn = document.createElement('div');
      styleReset(warn);
      warn.setAttribute('role', selectorMissing(selector) ? 'status' : 'alert');
      Object.assign(warn.style, {
        color: selectorMissing(selector) ? '#24324a' : '#6a4b12',
        background: selectorMissing(selector) ? '#eef3fb' : '#fff4e5',
        fontSize: '14px', fontWeight: '650', lineHeight: '1.45',
        padding: '10px 12px', margin: '0 4px 8px', borderRadius: '8px',
      });
      warn.textContent = selectorMissing(selector)
        ? (popupPositional ? WRONG_WARNING : LATER_WARNING)
        : POSITION_WARNING;
      actionPopup.appendChild(warn);
    }

    const actions = [
      ['Edit text', () => openEditTextPanel(el, selector)],
      ['Delete element', () => openDeleteConfirm(el, selector)],
      ['✎ Edit element', () => openEditElementPanel(el, selector)],
      ['Whole page', () => openWholePagePanel(null)],
      ['⬆ Add above', () => openInsertPanel(selector, 'insert_before')],
      ['⬇ Add below', () => openInsertPanel(selector, 'insert_after')],
      ['⧉ Duplicate', () => { recordAndApply({ selector, type: 'duplicate' }); closeActionPopup(); }],
      ['🎯 Set as goal', () => openGoalPanel(el, selector, scope)],
      ['When this appears', () => openElementGoalPanel(el, selector, scope)],
      ['🗑 Remove', () => { recordAndApply({ selector, type: 'remove' }); closeActionPopup(); }],
    ];
    actions.forEach(([label, handler]) => {
      const item = document.createElement('div');
      styleReset(item);
      Object.assign(item.style, { padding: '8px 10px', borderRadius: '6px', cursor: 'pointer', color: COLORS.ink });
      item.textContent = label;
      item.addEventListener('mouseenter', () => { item.style.background = '#f4f2fe'; });
      item.addEventListener('mouseleave', () => { item.style.background = ''; });
      item.addEventListener('click', handler);
      actionPopup.appendChild(item);
    });

    const cancel = document.createElement('div');
    styleReset(cancel);
    Object.assign(cancel.style, { padding: '8px 10px', borderRadius: '6px', cursor: 'pointer', color: '#6b6f83', textAlign: 'center', marginTop: '2px' });
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', closeActionPopup);
    actionPopup.appendChild(cancel);
  }

  // Records a NEW change (from a quick action, not from editing an existing
  // list entry) — applies directly to the live DOM, no reload needed, since
  // adding something new doesn't require reversing anything.
  function ensureApplier() {
    if (editorApplier || !window.PivitRuntime || typeof window.PivitRuntime.createApplier !== 'function') return editorApplier;
    editorApplier = window.PivitRuntime.createApplier(document, {
      // Don't let a broad selector rewrite the editor chrome.
      skip: (el) => !!(root && (el === root || root.contains(el))),
    });
    return editorApplier;
  }

  function recordAndApply(change) {
    const applier = ensureApplier();
    const key = 'edit:' + allChanges.length;
    if (applier) applier.applyOne(change, key);
    else applyChange(change, key);
    allChanges.push(change);
    noteEdit();
  }

  // --- Editor panel: one generic panel used everywhere. With several fields it
  // shows tabs (Edit element: HTML / CSS / JS); with one it's a plain textarea
  // (Add above/below, and Edit on a Changes-list entry). onApply(values) may
  // return { error } to keep the panel open with a message. ---
  function showEditorPanel(opts) {
    closeActionPopup();
    if (panelEl) panelEl.remove();
    const fields = opts.fields;

    panelEl = document.createElement('div');
    if (opts.id) panelEl.id = opts.id;
    styleReset(panelEl);
    Object.assign(panelEl.style, {
      position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
      zIndex: String(Z), background: '#fff', border: `1px solid ${COLORS.border}`, borderRadius: '12px',
      boxShadow: '0 12px 40px rgba(19,23,35,0.25)', padding: '20px', width: '560px', maxWidth: '92vw',
      maxHeight: '90vh', overflowY: 'auto', color: COLORS.ink, fontSize: '13px',
    });
    // Keep keystrokes typed into our panel away from the host page's own
    // keyboard shortcuts (many sites bind single keys like "/" or "s").
    ['keydown', 'keyup', 'keypress'].forEach((evt) => panelEl.addEventListener(evt, (e) => e.stopPropagation()));
    document.body.appendChild(panelEl);

    const title = document.createElement('div');
    styleReset(title);
    title.style.fontWeight = '700';
    title.style.fontSize = '14px';
    title.style.wordBreak = 'break-word';
    title.textContent = opts.title;
    panelEl.appendChild(title);

    if (opts.subtitle) {
      const sub = document.createElement('div');
      styleReset(sub);
      Object.assign(sub.style, { fontSize: '11px', color: '#6b6f83', marginTop: '2px', wordBreak: 'break-all', fontFamily: 'Menlo, monospace' });
      sub.textContent = opts.subtitle;
      panelEl.appendChild(sub);
    }

    if (opts.warning) {
      const warn = document.createElement('div');
      styleReset(warn);
      warn.id = 'pivit-goal-warning';
      warn.setAttribute('role', 'alert');
      Object.assign(warn.style, {
        marginTop: '12px', padding: '14px 16px', borderRadius: '10px',
        background: '#fff4e5', color: '#6a4b12', fontSize: '16px', fontWeight: '650', lineHeight: '1.45',
      });
      warn.textContent = opts.warning;
      if (typeof opts.onEditText === 'function') {
        const instead = makeButton('Edit the text instead', '#fff', () => {
          const fn = opts.onEditText;
          if (panelEl) { panelEl.remove(); panelEl = null; }
          fn();
        });
        instead.id = 'pivit-edit-text-instead';
        instead.style.display = 'block';
        instead.style.width = '100%';
        instead.style.marginTop = '10px';
        instead.style.color = COLORS.ink;
        warn.appendChild(instead);
      }
      panelEl.appendChild(warn);
    }

    const areas = {}, hints = {}, tabBtns = {};
    const multi = fields.length > 1;

    if (multi) {
      const tabRow = document.createElement('div');
      styleReset(tabRow);
      Object.assign(tabRow.style, { display: 'flex', gap: '6px', margin: '12px 0 8px' });
      fields.forEach((f) => {
        const t = makeButton(f.label, '#f0f0f7', () => selectTab(f.key));
        t.style.padding = '6px 16px';
        t.style.fontSize = '12px';
        tabBtns[f.key] = t;
        tabRow.appendChild(t);
      });
      panelEl.appendChild(tabRow);
    } else {
      const spacer = document.createElement('div');
      styleReset(spacer);
      spacer.style.height = '10px';
      panelEl.appendChild(spacer);
    }

    fields.forEach((f) => {
      const ta = document.createElement(f.line ? 'input' : 'textarea'); // line: a one-line value (e.g. a label), not code
      styleReset(ta);
      Object.assign(ta.style, {
        display: 'block', width: '100%', height: f.line ? 'auto' : (multi ? '240px' : '170px'), padding: '10px',
        border: `1px solid ${COLORS.border}`, borderRadius: '8px', fontFamily: 'Menlo, Consolas, monospace',
        fontSize: '12px', color: COLORS.ink, background: '#fff', resize: f.line ? 'none' : 'vertical',
      });
      if (f.line) ta.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doApply(); } });
      ta.setAttribute('spellcheck', 'false');
      ta.placeholder = f.placeholder || '';
      ta.value = f.value || '';
      areas[f.key] = ta;
      panelEl.appendChild(ta);

      const hint = document.createElement('div');
      styleReset(hint);
      Object.assign(hint.style, { fontSize: '11px', color: '#6b6f83', marginTop: '6px', lineHeight: '1.4' });
      hint.textContent = f.hint || '';
      hints[f.key] = hint;
      panelEl.appendChild(hint);
    });

    function selectTab(key) {
      fields.forEach((f) => {
        const on = f.key === key;
        areas[f.key].style.display = on ? 'block' : 'none';
        hints[f.key].style.display = on ? 'block' : 'none';
        if (multi) {
          tabBtns[f.key].style.background = on ? COLORS.indigo : '#f0f0f7';
          tabBtns[f.key].style.color = on ? '#fff' : COLORS.ink;
        }
      });
      areas[key].focus();
    }

    const errEl = document.createElement('div');
    styleReset(errEl);
    Object.assign(errEl.style, { color: COLORS.danger, fontSize: '12px', marginTop: '8px', minHeight: '0' });
    panelEl.appendChild(errEl);

    const row = document.createElement('div');
    styleReset(row);
    Object.assign(row.style, { display: 'flex', gap: '8px', marginTop: '12px' });
    function doApply() {
      const values = {};
      fields.forEach((f) => { values[f.key] = areas[f.key].value; });
      const result = opts.onApply(values);
      if (result && result.error) { errEl.textContent = result.error; return; }
      if (panelEl) { panelEl.remove(); panelEl = null; }
    }
    const applyBtn = makeButton(opts.applyLabel || 'Apply', COLORS.indigo, doApply);
    applyBtn.style.flex = '1';
    const cancelBtn = makeButton('Cancel', '#f0f0f7', () => { panelEl.remove(); panelEl = null; });
    cancelBtn.style.flex = '1';
    cancelBtn.style.color = COLORS.ink;
    row.appendChild(applyBtn);
    row.appendChild(cancelBtn);
    panelEl.appendChild(row);

    selectTab(fields[0].key);
  }

  // The element's current markup, minus the empty style="" attributes our own
  // hover highlight leaves behind on elements the pointer passed over.
  function cleanOuterHTML(el) {
    const clone = el.cloneNode(true);
    [clone].concat(Array.from(clone.querySelectorAll('[style]'))).forEach((n) => {
      if (n.getAttribute('style') === '') n.removeAttribute('style');
    });
    return clone.outerHTML;
  }

  const collapse = (str) => str.replace(/\s+/g, ' ').trim();

  // A whole-element edit that only changes the text is stored as Edit text.
  // Nested markup, a different tag, or a real attribute change stays a replace.
  function changeFromHtmlEdit(selector, beforeHtml, afterHtml) {
    if (window.PivitRuntime && typeof window.PivitRuntime.changeFromHtmlEdit === 'function') {
      return window.PivitRuntime.changeFromHtmlEdit(selector, beforeHtml, afterHtml);
    }
    return { selector, type: 'replace', value: afterHtml };
  }

  // The three parts of "Edit element" are stored as three separate entries.
  const EDIT_SET_TYPES = ['replace', 'stylesheet', 'js'];

  // Indexes (into allChanges) of the entries that make up one element's edit set:
  // same selector, one slot per type. If an entry was clicked in the list
  // (pinnedIdx), that exact entry fills its own slot — so with look-alike
  // duplicates, the tab you opened from edits the entry you clicked.
  function findEditSet(selector, pinnedIdx) {
    const slot = {};
    if (pinnedIdx !== null && pinnedIdx !== undefined) slot[allChanges[pinnedIdx].type] = pinnedIdx;
    EDIT_SET_TYPES.forEach((t) => {
      if (slot[t] !== undefined) return;
      const i = allChanges.findIndex((c) => c.selector === selector && c.type === t);
      if (i !== -1) slot[t] = i;
    });
    return slot;
  }

  // "Edit element": HTML / CSS / JS in one panel. Used for a fresh element AND
  // for re-editing one: if this selector already has replace/stylesheet/js
  // entries, they open pre-filled and are updated in place — change just the
  // HTML and the CSS and JS entries are left exactly as they were. Clearing a
  // tab removes that part. A fresh set applies live; editing existing entries
  // replays on a clean page (see reloadAndReplay).
  function openEditSetPanel(el, selector, pinnedIdx) {
    const slot = findEditSet(selector, pinnedIdx);
    const editing = Object.keys(slot).length > 0;
    const target = el || document.querySelector(selector); // null if nothing matches right now
    const cur = (t) => (slot[t] !== undefined ? allChanges[slot[t]] : null);

    const baseHtml = cur('replace') ? cur('replace').value : (target ? cleanOuterHTML(target) : '');
    const cssSkeleton = `${selector} {\n  \n}`;

    const replaceWarning = replaceHtmlWarning(target);
    showEditorPanel({
      title: 'Edit element',
      subtitle: selector,
      warning: replaceWarning,
      onEditText: replaceWarning && target ? () => openEditTextPanel(target, selector) : null,
      fields: [
        { key: 'html', label: 'HTML', value: baseHtml,
          hint: cur('replace')
            ? "This is the markup the element is being replaced with. Edit it to tweak the replacement. Clear this tab to put back the page's original element."
            : "The element's current markup on the page, including the effect of any other changes you've made to it. Edit it, or paste new HTML to replace it. Leave it unchanged to keep the element as it is. If the only difference is the text, it is saved as an Edit text change." },
        { key: 'css', label: 'CSS', value: cur('stylesheet') ? cur('stylesheet').value : cssSkeleton,
          hint: "Plain CSS applied to the whole page" + (cur('stylesheet') ? '.' : ', pre-filled with a rule for this element.') +
            " Add !important to beat the site's own styles — z-index, colours, :hover and media queries all work. If you change the element's id or classes above, update the selector here too." +
            (cur('stylesheet') ? ' Clear this tab to remove the CSS.' : '') },
        { key: 'js', label: 'JS', value: cur('js') ? cur('js').value : '', placeholder: "el.addEventListener('click', () => console.log('clicked'));",
          hint: 'Runs once for the selected element — "el" is that element. Applied after the HTML and CSS.' + (cur('js') ? ' Clear this tab to remove the JS.' : '') },
      ],
      applyLabel: editing ? 'Save change' : 'Apply',
      onApply: (v) => {
        const html = v.html.trim();
        const css = v.css.trim();
        const js = v.js.trim();
        const cssEmpty = !css || collapse(css) === collapse(cssSkeleton);
        const next = { replace: null, stylesheet: null, js: null };
        let changed = false;

        // Per part: unchanged -> keep the existing entry untouched; changed ->
        // update it; cleared -> drop it; new -> create it.
        if (cur('replace')) {
          if (!html) changed = true;
          else if (collapse(html) !== collapse(cur('replace').value)) {
            next.replace = changeFromHtmlEdit(selector, cur('replace').value, html);
            changed = true;
          }
          else next.replace = cur('replace');
        } else if (html && collapse(html) !== collapse(baseHtml)) {
          if (!target) return { error: "This selector doesn't match anything on the page right now, so its HTML can't be replaced." };
          next.replace = changeFromHtmlEdit(selector, baseHtml, html);
          changed = true;
        }
        if (cur('stylesheet')) {
          if (cssEmpty) changed = true;
          else if (collapse(css) !== collapse(cur('stylesheet').value)) { next.stylesheet = { ...cur('stylesheet'), value: css }; changed = true; }
          else next.stylesheet = cur('stylesheet');
        } else if (!cssEmpty) { next.stylesheet = { selector, type: 'stylesheet', value: css }; changed = true; }
        if (cur('js')) {
          if (!js) changed = true;
          else if (collapse(js) !== collapse(cur('js').value)) { next.js = { ...cur('js'), value: js }; changed = true; }
          else next.js = cur('js');
        } else if (js) { next.js = { selector, type: 'js', value: js }; changed = true; }

        if (!changed) return { error: editing ? 'Nothing changed yet.' : 'Nothing to apply yet — change the HTML, add some CSS, or add some JS.' };

        if (next.replace && next.replace.type === 'text') {
          const nameWarn = accessibleNameWarning(target, next.replace.value);
          if (nameWarn) return { error: nameWarn };
        }
        if (next.replace && next.replace.type === 'replace') {
          const nameWarn = accessibleNameWarningForHtml(next.replace.value);
          if (nameWarn) return { error: nameWarn };
        }

        const finalSet = [next.replace, next.stylesheet, next.js].filter(Boolean); // order matters: replace -> stylesheet -> js
        if (!editing) { finalSet.forEach(recordAndApply); return; }

        // Swap the old entries for the new ones where the first old one sat.
        const oldIdx = Object.keys(slot).map((t) => slot[t]).sort((x, y) => x - y);
        const oldSet = new Set(oldIdx);
        const before = allChanges.slice(0, oldIdx[0]);
        const after = allChanges.slice(oldIdx[0]).filter((_, j) => !oldSet.has(oldIdx[0] + j));
        allChanges = before.concat(finalSet, after);
        noteEdit();
        finishExistingEdit();
      },
    });
  }

  function openEditElementPanel(el, selector) { openEditSetPanel(el, selector, null); }

  // Plain text only. Stored as a text change, the same kind preview already
  // applies by setting the element's text. HTML, CSS and JS stay on Edit element.
  function openEditTextPanel(el, selector) {
    const existingIdx = allChanges.findIndex((change) => change && change.type === 'text' && change.selector === selector);
    const current = existingIdx === -1
      ? readText(el)
      : String(allChanges[existingIdx].value || '');
    showEditorPanel({
      id: 'pivit-edit-text-panel',
      title: 'Edit text',
      subtitle: 'The words on this element. Icons inside it stay as they are.',
      fields: [{
        key: 'text',
        label: 'Text',
        value: current,
        hint: 'Type the words visitors should see. No HTML. Icons and pictures inside this element stay as they are.',
      }],
      applyLabel: existingIdx === -1 ? 'Apply' : 'Save change',
      onApply: (values) => {
        const value = values.text;
        const nameWarn = accessibleNameWarning(el, value);
        if (nameWarn) return { error: nameWarn };
        if (!String(value || '').trim()) return { error: 'Enter the text you want visitors to see.' };
        if (existingIdx === -1) {
          if (el && value === readText(el)) return { error: 'Nothing changed yet.' };
          recordAndApply({ selector, type: 'text', value });
          return;
        }
        if (value === String(allChanges[existingIdx].value || '')) return { error: 'Nothing changed yet.' };
        allChanges[existingIdx] = { ...allChanges[existingIdx], type: 'text', selector, value };
        noteEdit();
        finishExistingEdit();
      },
    });
  }

  // The first whole-page entry of this type, unless the Changes-list click
  // pinned a specific one. Element CSS and JS are a different type, so they
  // are never opened here.
  function pageChangeIndex(type, pinnedIdx) {
    if (pinnedIdx != null && allChanges[pinnedIdx] && allChanges[pinnedIdx].type === type) return pinnedIdx;
    return allChanges.findIndex((c) => c && c.type === type);
  }

  function openWholePagePanel(pinnedIdx) {
    const cssIdx = pageChangeIndex('page_css', pinnedIdx);
    const jsIdx = pageChangeIndex('page_js', pinnedIdx);
    const editing = cssIdx !== -1 || jsIdx !== -1;
    const curCss = cssIdx === -1 ? '' : String(allChanges[cssIdx].value || '');
    const curJs = jsIdx === -1 ? '' : String(allChanges[jsIdx].value || '');

    showEditorPanel({
      id: 'pivit-whole-page-panel',
      title: 'Whole page',
      subtitle: 'This page, not one element',
      fields: [
        {
          key: 'css',
          label: 'CSS',
          value: curCss,
          hint: 'Plain CSS for the whole page. It is added once, as a single style tag in the head, and only while this variant is active. Clear this tab to remove it.',
        },
        {
          key: 'js',
          label: 'JS',
          value: curJs,
          placeholder: "document.documentElement.classList.add('pivit-offer');",
          hint: 'Runs once each time this page is viewed, not once for each element. There is no element here, so there is no el. An error is caught and does not stop the rest of the page. Clear this tab to remove it.',
        },
      ],
      applyLabel: editing ? 'Save change' : 'Apply',
      onApply: (v) => {
        const css = v.css.trim();
        const js = v.js.trim();
        const cssSame = css === curCss.trim();
        const jsSame = js === curJs.trim();
        if (cssSame && jsSame) {
          return { error: editing ? 'Nothing changed yet.' : 'Add some CSS or JavaScript, or cancel.' };
        }

        const cssChange = css ? { type: 'page_css', value: css } : null;
        const jsChange = js ? { type: 'page_js', value: js } : null;
        if (cssIdx === -1 && jsIdx === -1) {
          if (cssChange) recordAndApply(cssChange);
          if (jsChange) recordAndApply(jsChange);
          return;
        }

        const drop = new Set([cssIdx, jsIdx].filter((i) => i !== -1));
        const kept = allChanges.filter((_, i) => !drop.has(i));
        const insertAt = Math.min.apply(null, [cssIdx, jsIdx].filter((i) => i !== -1));
        let removedBefore = 0;
        drop.forEach((i) => { if (i < insertAt) removedBefore += 1; });
        const at = insertAt - removedBefore;
        const block = [cssChange, jsChange].filter(Boolean);
        allChanges = kept.slice(0, at).concat(block, kept.slice(at));
        noteEdit();
        finishExistingEdit();
      },
    });
  }

  // Goals are stored once for the experiment and apply to every variant.
  // The id is generated and stays put if the name is renamed. A test whose
  // variants were saved with different goals still writes this variant only.
  function suggestGoalLabel(el, suffix) {
    const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
    let base = el && el.id ? slug(el.id) : '';
    if (!base && el) base = slug((el.textContent || '').trim().split(/\s+/).slice(0, 3).join(' '));
    if (!base) base = el && el.tagName ? el.tagName.toLowerCase() : 'element';
    const tail = suffix || 'click';
    let label = `${base}_${tail}`;
    let n = 2;
    while (allGoals.some((g) => (g.name || g.id) === label)) label = `${base}_${tail}_${n++}`;
    return label;
  }
  function newGoalId() {
    return 'g_' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  }
  function variantGoalsDiffer() {
    return goalsScope === 'divergent';
  }

  function isClickableElement(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a' || tag === 'button' || tag === 'summary' || tag === 'label' || tag === 'select' || tag === 'textarea') return true;
    if (tag === 'input') {
      const type = String((el.getAttribute && el.getAttribute('type')) || 'text').toLowerCase();
      return type !== 'hidden';
    }
    const role = String((el.getAttribute && el.getAttribute('role')) || '').toLowerCase();
    return role === 'button' || role === 'link' || role === 'tab' || role === 'menuitem'
      || role === 'checkbox' || role === 'radio' || role === 'switch' || role === 'option';
  }

  function clickGoalWarning(el, selector) {
    if (!isClickableElement(el)) {
      const tag = el && el.tagName ? el.tagName.toLowerCase() : '';
      if (/^h[1-6]$/.test(tag)) return HEADING_GOAL_WARNING;
      if (tag === 'p' || tag === 'span' || tag === 'em' || tag === 'strong' || tag === 'small' || tag === 'li') return TEXT_GOAL_WARNING;
      if (tag === 'img') return 'This is an image. If people click it, pick the link or button around it.';
      return FIT_GOAL_WARNING;
    }
    if (window.PivitRuntime && typeof window.PivitRuntime.isPositionalSelector === 'function' && window.PivitRuntime.isPositionalSelector(selector)) {
      return POSITION_WARNING;
    }
    return '';
  }

  function openGoalPanel(pickedEl, chosenSelector, scope) {
    // If the pick landed on the text/icon inside a button or link, the goal belongs on the
    // button or link itself — that's what visitors actually click.
    const clickable = pickedEl.closest('a, button, [role="button"], input[type="submit"], input[type="button"]') || pickedEl;
    let selector = chosenSelector || getSelector(clickable);
    if (clickable !== pickedEl) {
      selector = (scope === 'similar' && window.PivitRuntime)
        ? window.PivitRuntime.generaliseSelector(clickable, pageQuery)
        : getSelector(clickable);
    }
    const existing = allGoals.find((g) => (g.type || 'click') === 'click' && g.selector === selector);
    const warning = clickGoalWarning(clickable, selector);
    showEditorPanel({
      title: 'Set as click goal',
      subtitle: selector,
      warning: warning,
      fields: [{
        key: 'label', label: 'Goal name', line: true, value: suggestGoalLabel(clickable),
        hint: 'A click on this element counts as a conversion for every variant, including Control. The name is what you see in results. Repeat clicks from the same visitor are counted once. ' +
          (clickable !== pickedEl ? 'Using the button or link around what you clicked. ' : '') +
          (variantGoalsDiffer() ? 'This test’s variants do not share the same goals, so this one is saved on this variant only.' : ''),
      }],
      applyLabel: 'Set goal',
      onApply: (v) => {
        const label = v.label.trim();
        if (existing) return { error: `This element is already a goal ("${existing.name || existing.id || existing.selector}"). Remove it from the Goals list first to change its name.` };
        if (!label || label.length > 100) return { error: 'Give the goal a name of 100 characters or fewer.' };
        if (allGoals.some((g) => (g.name || g.id) === label)) return { error: `A goal called "${label}" already exists — choose a different name.` };
        allGoals.push({ type: 'click', selector, id: newGoalId(), name: label });
        noteEdit();
      },
    });
  }

  // The selected element itself, not the button around it. Appearing is not
  // a click. The address does not have to change.
  function openElementGoalPanel(pickedEl, chosenSelector) {
    const selector = chosenSelector || getSelector(pickedEl);
    const existing = allGoals.find((g) => g.type === 'element' && g.selector === selector);
    const positional = window.PivitRuntime
      && typeof window.PivitRuntime.isPositionalSelector === 'function'
      && window.PivitRuntime.isPositionalSelector(selector);
    showEditorPanel({
      title: 'When this element appears',
      subtitle: selector,
      warning: positional ? POSITION_WARNING : '',
      fields: [{
        key: 'label', label: 'Goal name', line: true, value: suggestGoalLabel(pickedEl, 'appears'),
        hint: 'When this element appears on the page, it counts as a conversion for every variant, including Control. The address does not have to change. Each visitor is counted once. The name is what you see in results. ' +
          (variantGoalsDiffer() ? 'This test’s variants do not share the same goals, so this one is saved on this variant only.' : ''),
      }],
      applyLabel: 'Set goal',
      onApply: (v) => {
        const label = v.label.trim();
        if (existing) return { error: `This element is already a goal ("${existing.name || existing.id || existing.selector}"). Remove it from the Goals list first to change its name.` };
        if (!label || label.length > 100) return { error: 'Give the goal a name of 100 characters or fewer.' };
        if (allGoals.some((g) => (g.name || g.id) === label)) return { error: `A goal called "${label}" already exists — choose a different name.` };
        allGoals.push({ type: 'element', selector, id: newGoalId(), name: label });
        noteEdit();
      },
    });
  }

  function openInsertPanel(selector, insertType) {
    showEditorPanel({
      title: insertType === 'insert_before' ? 'Add HTML above this element' : 'Add HTML below this element',
      subtitle: selector,
      fields: [{ key: 'html', label: 'HTML', value: '', placeholder: '<div>New content…</div>' }],
      applyLabel: 'Apply',
      onApply: (v) => {
        const value = v.html.trim();
        if (!value) return { error: 'Enter some HTML to insert.' };
        recordAndApply({ selector, type: insertType, value });
      },
    });
  }

  function askConfirm(opts) {
    return new Promise((resolve) => {
      closeActionPopup();
      if (panelEl) panelEl.remove();
      let settled = false;
      function finish(value) {
        if (settled) return;
        settled = true;
        if (panelEl) { panelEl.remove(); panelEl = null; }
        resolve(value);
      }
      panelEl = document.createElement('div');
      panelEl.id = opts.id;
      panelEl.setAttribute('role', 'alertdialog');
      panelEl.setAttribute('aria-modal', 'true');
      styleReset(panelEl);
      Object.assign(panelEl.style, {
        position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
        zIndex: String(Z), background: '#fff', border: `1px solid ${COLORS.border}`, borderRadius: '12px',
        boxShadow: '0 12px 40px rgba(19,23,35,0.25)', padding: '24px', width: '460px', maxWidth: '92vw',
        color: COLORS.ink, fontSize: '16px', lineHeight: '1.45',
      });
      ['keydown', 'keyup', 'keypress'].forEach((evt) => panelEl.addEventListener(evt, (e) => e.stopPropagation()));
      document.body.appendChild(panelEl);

      const title = document.createElement('div');
      styleReset(title);
      title.style.fontWeight = '750';
      title.style.fontSize = '20px';
      title.style.marginBottom = '10px';
      title.textContent = opts.title;
      panelEl.appendChild(title);

      const detail = document.createElement('div');
      styleReset(detail);
      detail.id = opts.id + '-detail';
      detail.style.fontSize = '18px';
      detail.style.lineHeight = '1.45';
      detail.style.marginBottom = '16px';
      detail.textContent = opts.detail;
      panelEl.appendChild(detail);

      const row = document.createElement('div');
      styleReset(row);
      Object.assign(row.style, { display: 'flex', gap: '8px' });
      const yes = makeButton(opts.confirmLabel, COLORS.indigo, () => finish(true));
      yes.id = opts.id + '-yes';
      yes.style.flex = '1';
      yes.style.fontSize = '16px';
      const no = makeButton(opts.cancelLabel, '#f0f0f7', () => finish(false));
      no.id = opts.id + '-no';
      no.style.flex = '1';
      no.style.color = COLORS.ink;
      no.style.fontSize = '16px';
      row.appendChild(yes);
      row.appendChild(no);
      panelEl.appendChild(row);
    });
  }

  async function resetVariant() {
    const yes = await askConfirm({
      id: 'pivit-reset-confirm',
      title: 'Reset this variant?',
      detail: 'This puts the variant back to the last saved version and clears unsaved changes.',
      confirmLabel: 'Reset this variant',
      cancelLabel: 'Cancel',
    });
    if (!yes) return;
    const saved = cloneSaved(savedState);
    allChanges = saved.changes;
    allGoals = saved.goals;
    stepsNote = saved.stepsNote;
    if (stepsInput) stepsInput.value = stepsNote;
    savePhase = 'idle';
    saveError = '';
    noteEdit();
    replayOnPage();
  }

  async function removeAllChanges() {
    if (!allChanges.length) return;
    const yes = await askConfirm({
      id: 'pivit-remove-confirm',
      title: 'Remove all changes?',
      detail: 'This clears every change on this variant. Nothing is saved until you press Save. You can undo this.',
      confirmLabel: 'Remove all changes',
      cancelLabel: 'Cancel',
    });
    if (!yes) return;
    allChanges = [];
    noteEdit();
    replayOnPage();
  }

  // --- Save ---
  async function onSave() {
    if (savePhase === 'saving') return;
    if (experimentStatus === 'running') {
      const yes = await askConfirm({
        id: 'pivit-live-save-confirm',
        title: 'Save this live test?',
        detail: 'This will change the live test for visitors now.',
        confirmLabel: 'Save the live test',
        cancelLabel: 'Cancel',
      });
      if (!yes) return;
    }
    savePhase = 'saving';
    saveError = '';
    if (statusEl) statusEl.textContent = '';
    refreshToolbarState();
    try {
      const body = await saveWorkingSet(allChanges, allGoals);
      if (!body || body.error || !changesConfirmed(allChanges, body.changes)) {
        throw new Error('The saved test does not match this edit. Your changes are still here.');
      }
      if (typeof body.steps_note === 'string') {
        stepsNote = body.steps_note;
        if (stepsInput) stepsInput.value = stepsNote;
      }
      if (Array.isArray(body.goals)) allGoals = body.goals;
      const reported = Number(body.content_revision);
      if (Number.isInteger(reported) && reported >= 1) contentRevision = reported;
      savedSnapshot = currentSnapshot();
      savedState = cloneSaved({ changes: allChanges, goals: allGoals, stepsNote });
      if (history) history.replacePresent(historyState());
      clearPersistedWorkingSet();
      savePhase = 'idle';
      saveError = '';
      refreshToolbarState();
    } catch (err) {
      if (err.body && err.body.code === 'archived') {
        showExpiredNotice(err.body);
        if (root && root.parentNode) root.parentNode.removeChild(root);
        return;
      }
      savePhase = 'failed';
      saveError = err && err.message
        ? err.message
        : 'The save did not go through. Your changes are still here.';
      persistWorkingSet();
      refreshToolbarState();
    }
  }

  // --- Boot ---
  async function boot() {
    if (!VARIANT_ID || !TOKEN) {
      console.error('[pivit-editor] missing variant id or token — cannot start.');
      return;
    }
    try {
      const variant = await fetchVariant();
      experimentId = String(variant.experiment_id || '');
      experimentName = variant.experiment_name || '';
      variantName = variant.name || '';
      experimentStatus = variant.experiment_status || '';
      experimentStatusLabel = variant.experiment_status_label || experimentStatus;
      editWarning = variant.edit_warning || '';
      goalsScope = variant.goals_scope || 'shared';
      if (experimentStatus === 'archived') {
        showExpiredNotice({
          message: variant.message || variant.error,
          error: variant.error,
          test: variant.test || {
            name: experimentName,
            status_label: experimentStatusLabel || 'Archived',
          },
          variant: variant.variant || { name: variantName },
        });
        return;
      }
      const serverChanges = Array.isArray(variant.changes) ? variant.changes : [];
      const serverGoals = Array.isArray(variant.goals) ? variant.goals : [];
      stepsNote = typeof variant.steps_note === 'string' ? variant.steps_note : '';
      const reportedRevision = Number(variant.content_revision);
      contentRevision = Number.isInteger(reportedRevision) && reportedRevision >= 1 ? reportedRevision : 1;
      savedState = cloneSaved({
        changes: serverChanges,
        goals: serverGoals,
        stepsNote: stepsNote.replace(/\s+/g, ' ').trim(),
      });
      savedSnapshot = canon({
        changes: serverChanges,
        goals: serverGoals,
        steps_note: savedState.stepsNote,
      });

      // A working set left over from a reload-and-replay (an in-progress,
      // not-yet-saved edit) takes precedence over what's on the server, but
      // only when it was stored for this experiment and this variant.
      // localStorage is the fallback when the tab was closed after a failed save.
      const persisted = readPersistedWorkingSet();
      allChanges = persisted ? persisted.changes : serverChanges;
      allGoals = persisted && persisted.goals !== null ? persisted.goals : serverGoals;
      if (persisted && typeof persisted.stepsNote === 'string') stepsNote = persisted.stepsNote;
      const bootState = historyState();
      if (persisted && persisted.history) {
        history = createEditorHistory(bootState, persisted.history);
        if (!sameEditorState(history.current(), bootState)) history = createEditorHistory(bootState);
      } else {
        history = createEditorHistory(bootState);
      }
      clearStaleEditorState();
      if (persisted) persistWorkingSet();

      const applier = ensureApplier();
      if (applier) applier.applyAll(allChanges, 'edit');
      else allChanges.forEach((change, i) => applyChange(change, 'edit:' + i));

      buildToolbar();
      refreshToolbarState();
    } catch (err) {
      if (err.body && err.body.code === 'archived') {
        showExpiredNotice(err.body);
        return;
      }
      const banner = document.createElement('div');
      styleReset(banner);
      Object.assign(banner.style, {
        position: 'fixed', top: '0', left: '0', right: '0', zIndex: String(Z), background: '#fdeaea',
        color: '#8a2d2d', padding: '14px', textAlign: 'center', fontFamily: '-apple-system, sans-serif', fontSize: '14px',
      });
      banner.textContent = `pivitlab editor couldn't start: ${err.message}`;
      document.body.appendChild(banner);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
