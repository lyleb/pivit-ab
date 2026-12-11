/* Sites list at the phone breakpoint.
   Renders the real dashboard in Chrome and checks 390px and 412px.
   Wider widths stay in a row. Skips when Chrome is not installed. */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', 'public');
const CHROME = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/local/bin/google-chrome',
].filter(Boolean).find((item) => fs.existsSync(item));

if (!CHROME) {
  console.log('site-row layout check skipped: Chrome is not installed');
  process.exit(0);
}

const SITES = [
  site('11111111-1111-4111-8111-111111111111', 'topcounts.cards'),
  site('22222222-2222-4222-8222-222222222222', 'site2-spa.netlify.app'),
  site('33333333-3333-4333-8333-333333333333', 'demo.pivitlab.com'),
  site('44444444-4444-4444-8444-444444444444', 'heclr.com'),
  site('55555555-5555-4555-8555-555555555555', 'this-is-a-very-long-hostname-for-wrapping.example.co.uk'),
];

function site(id, domain) {
  return {
    id,
    name: domain,
    domains: [domain],
    public_key: 'site_0123456789abcdef',
    verified: false,
    conflict: false,
    ga4_measurement_id: '',
    ga4_enabled: false,
    ga4_available: false,
    datalayer_events: false,
    signals_enabled: false,
    signals_sample_rate: 1,
    signals_account_enabled: false,
  };
}

const ME = {
  role: 'owner',
  membership: 'owner',
  email: 'owner@heclr.com',
  superadmin: false,
  emergency: false,
  snippet_site_key: 'site_0123456789abcdef',
  account: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Heclr', archived: false },
};

function sendJson(res, body) {
  const data = JSON.stringify(body);
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/auth/me') return sendJson(res, ME);
      if (url.pathname === '/api/config') return sendJson(res, { appOrigin: 'https://pivitlab.com' });
      if (url.pathname === '/api/setup' || url.pathname === '/api/sites') {
        return sendJson(res, {
          needs_setup: false,
          site_choice_required: false,
          checklist: { visible: false, dismissed: true, started: true },
          sites: SITES,
          site: SITES[0],
        });
      }
      if (url.pathname === '/api/experiments/all') return sendJson(res, { experiments: [] });
      if (url.pathname === '/api/clients') return sendJson(res, { clients: [] });
      if (url.pathname === '/api/host-hits') return sendJson(res, { rows: [], by_host: [], excluded_windows: [] });
      if (url.pathname === '/api/review-requests') return sendJson(res, { requests: [] });
      if (url.pathname === '/api/notices') return sendJson(res, { notices: [] });
      return sendJson(res, {});
    }
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const filePath = path.normalize(path.join(ROOT, rel));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const types = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.ico': 'image/x-icon',
      };
      res.writeHead(200, { 'Content-Type': types[path.extname(filePath)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function launchChrome() {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pivit-site-row-'));
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--remote-debugging-port=0',
    `--user-data-dir=${dir}`,
    'about:blank',
  ], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not open a debugging port')), 15000);
    chrome.stderr.on('data', (chunk) => {
      buf += chunk.toString();
      const match = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ chrome, wsUrl: match[1], dir });
      }
    });
    chrome.on('exit', (code) => {
      if (!buf.includes('DevTools listening')) reject(new Error('Chrome exited ' + code));
    });
  });
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  const waits = [];
  const api = {
    send(method, params = {}, sessionId) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        const payload = { id, method, params };
        if (sessionId) payload.sessionId = sessionId;
        ws.send(JSON.stringify(payload));
      });
    },
    waitEvent(method, sessionId) {
      return new Promise((resolve) => waits.push({ method, sessionId, resolve }));
    },
    close() { ws.close(); },
  };
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(api));
    ws.addEventListener('error', () => reject(new Error('DevTools socket failed')));
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const waiting = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) waiting.reject(new Error(JSON.stringify(msg.error)));
        else waiting.resolve(msg.result);
        return;
      }
      const index = waits.findIndex((item) => item.method === msg.method && (!item.sessionId || item.sessionId === msg.sessionId));
      if (index !== -1) waits.splice(index, 1)[0].resolve(msg.params);
    });
  });
}

const MEASURE = `(() => {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom, text: (el.innerText || '').trim() };
  };
  const overlaps = (a, b) => a && b && a.w > 0 && b.w > 0 && a.x < b.right - 0.5 && a.right > b.x + 0.5 && a.y < b.bottom - 0.5 && a.bottom > b.y + 0.5;
  const rows = Array.from(document.querySelectorAll('#sites-list .site-row')).map((row) => {
    const name = row.querySelector('.site-name');
    const status = row.querySelector('.site-status');
    const actions = row.querySelector('.site-actions');
    const buttons = Array.from(actions.querySelectorAll('button')).filter((el) => getComputedStyle(el).display !== 'none');
    const nameBox = box(name);
    const statusBox = box(status);
    const buttonBoxes = buttons.map(box);
    const nameStyle = getComputedStyle(name);
    const actionsStyle = getComputedStyle(actions);
    return {
      flexDirection: getComputedStyle(row).flexDirection,
      name: nameBox,
      status: statusBox,
      statusLines: status.getClientRects().length,
      nameOverflowWrap: nameStyle.overflowWrap,
      namePosition: nameStyle.position,
      actionsPosition: actionsStyle.position,
      actionsMarginTop: actionsStyle.marginTop,
      actionsMarginLeft: actionsStyle.marginLeft,
      buttons: buttonBoxes,
      nameOverlapsButton: buttonBoxes.some((b) => overlaps(nameBox, b)),
      statusOverlapsButton: buttonBoxes.some((b) => overlaps(statusBox, b)),
      buttonsOverlap: buttonBoxes.some((a, i) => buttonBoxes.slice(i + 1).some((b) => overlaps(a, b))),
      row: box(row),
    };
  });
  return {
    rows,
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
  };
})()`;

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId);
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

async function setWidth(cdp, sessionId, width) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height: 1800,
    deviceScaleFactor: 2,
    mobile: width <= 720,
  }, sessionId);
  await evaluate(cdp, sessionId, `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
}

async function shootPanels(cdp, sessionId, file) {
  const box = await evaluate(cdp, sessionId, `(() => {
    const topEl = document.getElementById('home-list-card');
    topEl.scrollIntoView({ block: 'start' });
    const top = topEl.getBoundingClientRect();
    const bottom = document.getElementById('sites-card').getBoundingClientRect();
    return {
      x: 0,
      y: Math.max(0, top.y + window.scrollY - 12),
      w: window.innerWidth,
      h: Math.max(1, bottom.bottom - top.top + 24),
    };
  })()`);
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 1 },
  }, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

async function shootCard(cdp, sessionId, file) {
  const box = await evaluate(cdp, sessionId, `(() => {
    const card = document.getElementById('sites-card');
    card.scrollIntoView({ block: 'start' });
    const r = card.getBoundingClientRect();
    return { x: r.x, y: r.y + window.scrollY, w: r.width, h: r.height };
  })()`);
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 1 },
  }, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

function assertPhone(width, data) {
  assert.strictEqual(data.innerWidth, width, 'viewport ' + width);
  assert.ok(data.scrollWidth <= data.innerWidth + 1, width + ' page overflows horizontally');
  assert.ok(data.rows.length >= 4, 'sites rendered');
  data.rows.forEach((row) => {
    assert.strictEqual(row.flexDirection, 'column', row.name.text);
    assert.strictEqual(row.nameOverflowWrap, 'anywhere', row.name.text);
    assert.strictEqual(row.namePosition, 'static', row.name.text);
    assert.strictEqual(row.actionsPosition, 'static', row.name.text);
    assert.ok(!row.actionsMarginTop.startsWith('-'), row.name.text);
    assert.ok(!row.actionsMarginLeft.startsWith('-'), row.name.text);
    assert.strictEqual(row.statusLines, 1, row.name.text + ' status lines');
    assert.ok(row.status.w >= 140, row.name.text + ' status squeezed to ' + row.status.w);
    assert.ok(row.status.text === 'Snippet not seen yet', row.status.text);
    assert.ok(row.name.w >= row.row.w - 1, row.name.text + ' name is not full width');
    assert.ok(row.name.right <= row.row.right + 1, row.name.text + ' name overflows the row');
    assert.ok(row.status.right <= row.row.right + 1, row.name.text + ' status overflows the row');
    assert.strictEqual(row.nameOverlapsButton, false, row.name.text + ' overlaps a button');
    assert.strictEqual(row.statusOverlapsButton, false, row.name.text + ' status overlaps a button');
    assert.strictEqual(row.buttonsOverlap, false, row.name.text + ' buttons overlap');
    assert.ok(row.buttons.length === 3, row.name.text + ' buttons');
    assert.deepStrictEqual(row.buttons.map((button) => button.text), ['Test your snippet', 'Edit', 'Remove']);
    row.buttons.forEach((button) => {
      assert.ok(button.y >= row.status.bottom - 1, row.name.text + ' buttons are not under the status');
      assert.ok(button.right <= row.row.right + 1, row.name.text + ' button overflows');
    });
    const lines = row.buttons.reduce((groups, button) => {
      const group = groups.find((item) => Math.abs(item.y - button.y) < 4);
      if (group) group.buttons.push(button);
      else groups.push({ y: button.y, buttons: [button] });
      return groups;
    }, []);
    for (let i = 1; i < lines.length; i += 1) {
      const above = Math.max(...lines[i - 1].buttons.map((button) => button.bottom));
      assert.ok(lines[i].y >= above + 6, row.name.text + ' wrapped buttons have no gap');
    }
  });
  const longName = data.rows.find((row) => row.name.text.includes('very-long-hostname'));
  assert.ok(longName, 'long domain row');
  assert.ok(longName.name.h > longName.status.h, 'long domain did not wrap');
}

const PANEL_GAP = `(() => {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return { top: r.top, bottom: r.bottom, display: style.display, hidden: !!el.hidden, marginTop: style.marginTop };
  };
  const experiments = box(document.getElementById('home-list-card'));
  const checklist = box(document.getElementById('first-run'));
  const note = box(document.getElementById('first-run-phone'));
  const sites = box(document.getElementById('sites-card'));
  return {
    innerWidth: window.innerWidth,
    experimentsToSites: sites.top - experiments.bottom,
    sitesMargin: sites.marginTop,
    checklistDisplay: checklist.display,
    checklistHidden: checklist.hidden,
    experimentsToChecklist: checklist.display === 'none' ? null : checklist.top - experiments.bottom,
    checklistToSites: checklist.display === 'none' ? null : sites.top - checklist.bottom,
    noteDisplay: note.display,
    noteBetween: note.display !== 'none' && note.top >= experiments.bottom - 1 && sites.top >= note.bottom - 1,
  };
})()`;

function assertHiddenChecklistGap(width, gap) {
  assert.strictEqual(gap.checklistHidden, true, width + ' checklist');
  assert.strictEqual(gap.checklistDisplay, 'none', width + ' checklist display');
  assert.strictEqual(gap.noteDisplay, 'none', width + ' phone note');
  assert.strictEqual(gap.sitesMargin, '14px', width + ' sites margin');
  assert.ok(Math.abs(gap.experimentsToSites - 14) <= 1, width + ' experiments-to-sites gap ' + gap.experimentsToSites);
}

function assertDesktop(width, data) {
  assert.strictEqual(data.innerWidth, width, 'viewport ' + width);
  assert.ok(data.rows.length >= 4, 'sites rendered');
  data.rows.forEach((row) => {
    assert.strictEqual(row.flexDirection, 'row', width + ' ' + row.name.text);
    assert.ok(row.buttons.length === 3, row.name.text);
  });
  data.rows.filter((row) => row.name.text.length < 30).forEach((row) => {
    assert.ok(row.name.w < row.row.w * 0.7, width + ' ' + row.name.text + ' stretched across the row');
    assert.ok(row.buttons[0].x >= row.name.right - 1, width + ' ' + row.name.text + ' buttons are not beside the name');
    assert.ok(Math.abs(row.buttons[0].y - row.name.y) < 20, width + ' ' + row.name.text + ' stacked on desktop');
    assert.strictEqual(row.nameOverlapsButton, false, width + ' ' + row.name.text);
  });
}

async function phoneOnly(cdp, sessionId, hash, pageId) {
  await evaluate(cdp, sessionId, `location.hash = ${JSON.stringify(hash)}`);
  await evaluate(cdp, sessionId, `new Promise((resolve) => setTimeout(resolve, 50))`);
  return evaluate(cdp, sessionId, `(() => {
    const page = document.getElementById(${JSON.stringify(pageId)});
    const note = page.querySelector(':scope > .phone-only-note');
    const rest = Array.from(page.children).filter((el) => !el.classList.contains('phone-only-note'));
    return {
      note: note ? note.textContent.trim() : '',
      noteDisplay: note ? getComputedStyle(note).display : '',
      restHidden: rest.every((el) => getComputedStyle(el).display === 'none'),
    };
  })()`);
}

function stopChrome(launched) {
  if (!launched) return;
  try { process.kill(-launched.chrome.pid, 'SIGKILL'); } catch (err) { launched.chrome.kill('SIGKILL'); }
  fs.rmSync(launched.dir, { recursive: true, force: true });
}

async function main() {
  const { server, port } = await startServer();
  let launched;
  let cdp;
  try {
    launched = await launchChrome();
    cdp = await connect(launched.wsUrl);
    const created = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const attached = await cdp.send('Target.attachToTarget', { targetId: created.targetId, flatten: true });
    const sessionId = attached.sessionId;
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await setWidth(cdp, sessionId, 412);
    const loaded = cdp.waitEvent('Page.loadEventFired', sessionId);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html#sites` }, sessionId);
    await loaded;
    const count = await evaluate(cdp, sessionId, `new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        const rows = document.querySelectorAll('#sites-list .site-name');
        if (rows.length >= 4 || Date.now() - start > 8000) resolve(rows.length);
        else setTimeout(tick, 50);
      };
      tick();
    })`);
    assert.ok(count >= 4, 'sites did not render');

    const artifacts = '/opt/cursor/artifacts';
    for (const width of [390, 412, 720]) {
      await setWidth(cdp, sessionId, width);
      await evaluate(cdp, sessionId, `location.hash = '#sites'`);
      const data = await evaluate(cdp, sessionId, MEASURE);
      assertPhone(width, data);
      assertHiddenChecklistGap(width, await evaluate(cdp, sessionId, PANEL_GAP));
      if (fs.existsSync(artifacts) && (width === 412 || width === 720)) {
        await shootCard(cdp, sessionId, path.join(artifacts, `sites-list-${width}-after.png`));
        await shootPanels(cdp, sessionId, path.join(artifacts, `home-panels-${width}.png`));
      }
    }
    for (const width of [721, 1100]) {
      await setWidth(cdp, sessionId, width);
      await evaluate(cdp, sessionId, `location.hash = '#sites'`);
      const data = await evaluate(cdp, sessionId, MEASURE);
      assertDesktop(width, data);
      assertHiddenChecklistGap(width, await evaluate(cdp, sessionId, PANEL_GAP));
      if (fs.existsSync(artifacts) && width === 1100) {
        await shootPanels(cdp, sessionId, path.join(artifacts, 'home-panels-1100.png'));
      }
    }
    await setWidth(cdp, sessionId, 1100);
    await evaluate(cdp, sessionId, `document.getElementById('first-run').hidden = false`);
    const openChecklist = await evaluate(cdp, sessionId, PANEL_GAP);
    assert.strictEqual(openChecklist.checklistDisplay, 'block');
    assert.ok(Math.abs(openChecklist.experimentsToChecklist - 14) <= 1, 'checklist gap ' + openChecklist.experimentsToChecklist);
    assert.ok(Math.abs(openChecklist.checklistToSites - 14) <= 1, 'sites after checklist ' + openChecklist.checklistToSites);
    if (fs.existsSync(artifacts)) {
      await shootPanels(cdp, sessionId, path.join(artifacts, 'home-panels-1100-checklist.png'));
    }
    await evaluate(cdp, sessionId, `document.getElementById('first-run').hidden = true`);
    await setWidth(cdp, sessionId, 720);
    await evaluate(cdp, sessionId, `document.getElementById('first-run').hidden = false`);
    const phoneChecklist = await evaluate(cdp, sessionId, PANEL_GAP);
    assert.strictEqual(phoneChecklist.checklistDisplay, 'none');
    assert.strictEqual(phoneChecklist.noteDisplay, 'flex');
    assert.strictEqual(phoneChecklist.noteBetween, true);
    assert.ok(phoneChecklist.experimentsToSites > 14, '720 note gap ' + phoneChecklist.experimentsToSites);
    if (fs.existsSync(artifacts)) {
      await shootPanels(cdp, sessionId, path.join(artifacts, 'home-panels-720-note.png'));
    }
    await evaluate(cdp, sessionId, `document.getElementById('first-run').hidden = true`);

    await setWidth(cdp, sessionId, 412);
    for (const [hash, pageId] of [['#integrations', 'page-integrations'], ['#team', 'page-team'], ['#users', 'page-users']]) {
      const view = await phoneOnly(cdp, sessionId, hash, pageId);
      const expected = {
        '#integrations': 'Setting up integrations is available on desktop.',
        '#team': 'Managing team members and roles is available on desktop.',
        '#users': 'Managing users across agencies is available on desktop.',
      };
      assert.strictEqual(view.note, expected[hash], hash);
      assert.strictEqual(view.noteDisplay, 'flex', hash);
      assert.strictEqual(view.restHidden, true, hash);
    }
    console.log('site-row layout tests passed');
  } finally {
    if (cdp) cdp.close();
    stopChrome(launched);
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
