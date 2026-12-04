/**
 * pivitlab snippet — v0.10
 *
 * Usage on client site:
 *   <script src="https://your-api.example.com/snippet/ab.js?site=site_…"
 *           data-api="https://your-api.example.com"
 *           data-site="site_…"></script>
 *
 * data-site is the public site key and wins when it is valid. If a tag
 * manager keeps only src, the key is read from ?site= on that address.
 * ?api= is used only when data-api is missing. Tags that omit the key
 * (including ones that still point at pivit.click) keep working for the
 * original account only.
 *
 * Fetches active experiments for the current page, assigns the visitor
 * to a variant per experiment (sticky via localStorage), applies DOM
 * changes, and reports view/click events back to the API.
 *
 * Test traffic: ?pivit_qa=1 on the customer page is stored in localStorage and a
 * first-party cookie (pivit_qa). ?pivit_qa=0 clears both. While that flag is
 * set, event beacons include "is_test": true and API calls add pivit_qa=1.
 * No custom header is sent — sendBeacon cannot set one. Visitor ids starting
 * with v_pt are test traffic even without the flag.
 *
 * A demo test (test_type "demo") is test traffic only. A real visitor is not
 * bucketed: no assignment, no change, no view. pivit_qa and v_pt still run.
 *
 * Content revision: a view or conversion may include content_revision, the
 * version of the variant that was applied. Older snippets omit it. The API
 * then uses the revision stored on the variant. Clicks omit it.
 *
 * Change applied: a view beacon may include change_applied true or false.
 * True means every element selector was on the page and the change ran.
 * The field is left off when the variant has no element change to check,
 * and it is left off clicks and conversions. It rides on the view beacon,
 * so it does not add a request. Test visits still send it; the health
 * percentage leaves those visits out.
 *
 * Element targeting: an experiment may set element_selector. The URL rule
 * still has to match. The visitor is bucketed, the variant is applied, and
 * the view is sent only once that element is on the page. A MutationObserver
 * waits up to about four seconds. If the element never appears there is no
 * assignment, no view, and nothing is applied. Pages that will never have
 * the element are not held blank for that wait. Preview uses the same gate
 * and names the selector in the preview note. This is separate from when
 * the test starts (below). A test that starts on page load keeps this wait.
 *
 * Start the test when: activation_type is page_load, element, js_condition
 * or manual. page_load is the default and is today's behaviour, including
 * the four second element_selector wait when that field is set. element
 * waits for activation_value, a CSS selector, for as long as the visitor
 * stays on this page. It does not use the four second limit.
 * activation_value is the only selector for that start. A leftover
 * element_selector is ignored, so a stale value cannot stop the test.
 * js_condition waits until activation_value, an expression, is true. It is
 * checked when the DOM changes and every 500 milliseconds, for up to 10
 * minutes. A throw is caught. After three errors in a row, checking stops
 * and one message is written to the console. The page is not broken. manual
 * waits until the page calls pivit.activate with the experiment id,
 * including a call queued before this file loads as
 * pivit.push(['activate', id]). The visitor is assigned, the variant is
 * applied, and the view and GA4 experience_impression are sent only after
 * that start. A visitor who never reaches it is not assigned and is not
 * counted. If element_selector is also set on a page_load, js_condition, or
 * manual start, both have to be satisfied, and a delayed start uses its own
 * limit rather than four seconds. An element start does not also require
 * element_selector. An invalid selector or an unreadable
 * condition does not run the test. Leaving the address the test matched
 * cancels the watch. Preview shows the variant straight away and does not
 * wait. The editor (ab_edit) does not wait and does not count the visit.
 * pivit_qa is still stored as usual, and the view that is sent once the
 * test starts is still marked as test traffic.
 *
 * Preview mode: the dashboard opens ?ab_preview=<variant_id>&ab_preview_token=<token>.
 * The token is signed and expires. It can show a draft, paused or disabled
 * variant and never logs a view or conversion. An archived test is not shown:
 * the page gets an expired notice and the editor is not loaded. A preview link without a valid
 * token is ignored, so drafts are not served to anyone who guesses the URL.
 * If the URL still has an older ab_edit or ab_preview (a leftover from the
 * previous test), the last one wins, and preview applies only that experiment.
 * ?pivit_device=desktop|tablet|mobile (with a preview token) opens device
 * frames. The frame reloads the page without that parameter, so the variant's
 * CSS, HTML and JavaScript run inside the frame the same way they do live,
 * including whole-page CSS (page_css), whole-page JavaScript (page_js) and
 * a banner. Switching device or refreshing loads the frame again, including
 * JavaScript that runs once on load. A normal visit ignores pivit_device.
 *
 * delete hides the element and leaves the node in the page. A stable
 * selector becomes a stylesheet rule (display:none !important) before the
 * anti-flicker class is removed, so a later render does not flash the
 * original element. The node stays, because taking it out makes a
 * single-page app put it back or throw on its next update, and the editor
 * cannot undo a removal without reloading. A positional selector cannot use
 * that stylesheet: the rule would follow a different element if the layout
 * changed. That case is applied when the element appears, then the watch
 * stops. A selector that matches nothing is still reported, and a route
 * change tries again, using the same re-watch as any other element change.
 *
 * page_css adds one <style> in the head. Applying it again updates that tag
 * and does not add a second one. page_js runs at most once per experiment
 * per document, not once per element. A second apply, a new applier on the
 * same document (an SPA re-render or a later address), and the mutation
 * observer all leave it unrun. A thrown error is caught so the rest of the
 * page still runs. Element html, stylesheet and js are unchanged.
 *
 * banner is one bar for the page, at the top or the bottom. Sticky bars use
 * position:fixed; the others use position:absolute and scroll away. Either
 * way the page gets padding equal to the bar's height so the bar does not
 * cover the content. A viewport up to 640px wide uses a smaller type size
 * and tighter padding, which is what the mobile device frame is. Applying
 * the change again, starting a new applier on the same document (an SPA
 * route change), or a mutation all keep a single bar. The countdown is a
 * fixed instant, or the next Europe/London midnight. That midnight follows
 * British Summer Time, so the short day in spring and the long day in
 * autumn are both the real gap until midnight.
 *
 * insert_before and insert_after add the HTML once. Editing that HTML,
 * applying the same change again, a new applier on the same document, or a
 * later render that replaces the anchor all put the new block in place of
 * the old one. A second copy is not added. Re-watching a selector that has
 * not matched yet still inserts once. The editor's Remove and Undo drop the
 * block that was inserted.
 *
 * Anti-flicker: if the anti-flicker snippet (from the dashboard's "Copy
 * Snippet" popover) is also installed in <head>, it hides the page via an
 * `ab-hide` class on <html>. This file removes that class as soon as DOM
 * changes are applied, so the reveal happens as fast as possible rather than
 * waiting for anything else (e.g. goal-checking) to finish. It also removes
 * the class within 3 seconds, in a finally, if the config request is slow,
 * fails, or this file throws. The head snippet's own 3-second timeout stays
 * as a second net. The original page stays usable either way.
 *
 * Config cache: each page load asks for the running tests and does not store
 * the answer (cache time 0). A start, pause or rollback is on the next page
 * load. A tab that is already open keeps the variant it has until reload.
 *
 * Cookie/consent handling: this snippet writes to localStorage to recognize
 * a visitor, which generally requires consent under UK/EU rules (PECR, GDPR)
 * unless it's covered by a legitimate "strictly necessary" exemption — talk to
 * a lawyer or the client's DPO for a definitive answer on a given site. Before
 * doing anything, hasTrackingConsent() below checks, in order: (1) a manual
 * window.pivitConsent boolean, if the site owner has set one explicitly; (2)
 * Cookiebot; (3) OneTrust; (4) CookieYes. If none of those are present at all,
 * it defaults to running as before (unchanged behavior) — there's no CMP to
 * take a signal from, and whether that's fine is a call for whoever runs the
 * site. If a site uses a different CMP, wire up window.pivitConsent manually.
 *
 * Send to GA4: when the API includes a ga4 measurement id, an assignment
 * sends one experience_impression through the gtag or dataLayer already on
 * the page, unless that test's ga4_enabled is false. A missing flag still
 * sends, so a cached older response is unchanged. The parameter
 * exp_variant_string is the test name and id, then
 * the variant name and id, which is the shape VWO and Optimizely use. The
 * same page view is sent once. A single-page app sends it again when the
 * address changes. Preview and pivit_qa / v_pt visits are not sent. This
 * file does not load Google Analytics, does not call gtag.js, and does not
 * set Google cookies. If gtag and dataLayer are both missing, nothing is
 * sent. If Google Consent Mode has already set analytics storage to denied,
 * nothing is sent until that state is granted. Google Tag Manager gets one
 * plain dataLayer object, because gtag('event', ...) hides the fields from
 * Data Layer Variables. A gtag.js page with no Tag Manager still uses gtag.
 * The two are never both used for the same impression.
 *
 * Signals page views: the experiments response may include signals, with
 * enabled and a sample rate. When enabled is true, one page view is sent
 * for the full load and one for each later address. The send is queued
 * until after the variant is applied and the anti-flicker class is
 * removed, and it uses sendBeacon, or fetch with keepalive when
 * sendBeacon is missing. A missing signals field, or enabled not true,
 * sends nothing. That is also how a cached older response behaves.
 * Preview, the editor, device preview, and pivit_qa / v_pt visits send
 * nothing. The body is the site key, the path (the query string is
 * dropped apart from utm_source, utm_medium and utm_campaign), the
 * referrer host (blank when it is this site), the device class, and the
 * anonymous visitor id already stored for tests. Nothing else. Sampling
 * uses that sample rate and the same visitor split as ingest, so the
 * daily counts can be scaled back up. A throw is caught and does not
 * affect the test. Consent is hasTrackingConsent(), the same gate as the
 * rest of this file. That decision is made on the full page load. This
 * change does not watch the banner for a later grant or denial. Without
 * consent, nothing is sent and a visitor id is not read or stored for a
 * page view.
 *
 * Click goals use one listener on the document, in the capture phase. The
 * selector is checked when the visitor clicks, so an element added after
 * load, or replaced by a later render, still converts. The listener does
 * not call preventDefault or stopPropagation: a link still navigates, and
 * the conversion beacon is sent with that click. One beacon per visitor
 * per goal. Preview and the editor do not install the listener.
 *
 * Element goals (type "element") count a conversion when a CSS selector
 * appears in the document. The check runs as soon as the visitor is in the
 * test, then a MutationObserver watches for a later render, including a
 * checkout that swaps the step in place and leaves the address unchanged.
 * The first time the element is there, one conversion is sent and that
 * watch disconnects. A second appearance, including a later page load, does
 * not send again. Preview and the editor do not watch. A pivit_qa visit
 * still sends the conversion as test traffic, on the same beacon as a click.
 *
 * Custom goals (type "custom") count a conversion when the page calls
 * pivit.track('payment_complete') with that goal's event name. A second
 * argument, pivit.track('checkout_step', { step_name: 'confirmation' }),
 * is the properties. A goal may require up to 3 key = value conditions.
 * Every condition has to match, compared as text, so the number 4 matches
 * "4". A goal with no conditions counts every call with that event name.
 * A page can queue the call before this file loads with
 * window.pivit = window.pivit || []; pivit.push(['track', 'payment_complete']).
 * The queued form with properties is
 * pivit.push(['track', 'checkout_step', { step_name: 'confirmation' }]).
 * The same queue starts a manual test:
 * pivit.push(['activate', '<test key>']). After this file loads, that is
 * pivit.activate('<test key>'). An array already stored on window.pivit is
 * replayed. An existing object is kept, and track and activate are added
 * on it. One conversion per visitor per goal.
 * Preview and the editor do not send. A pivit_qa visit still sends the
 * conversion as test traffic.
 *
 * When the experiments response includes datalayer_events, the same goals
 * also count a dataLayer.push({ event: 'payment_complete' }), and only for
 * a test whose datalayer_events tick is not false. A payload from before
 * that field counts, which is how a cached response still behaves. The same
 * conditions are read from that object, so checkout_step with
 * step_name confirmation counts and checkout_step with step_name basket
 * does not. Entries already on dataLayer are scanned, and later pushes
 * are watched. The push itself is left alone. experience_impression, the
 * Send to GA4 event, is ignored, including a push this file makes. The
 * watch is not installed when the site has left the switch off. Preview
 * and the editor do not watch dataLayer for goals.
 *
 * Single-page apps: history.pushState, history.replaceState, popstate and
 * hashchange are watched. A change that leaves the address the same is
 * ignored. Changes inside about a tenth of a second collapse into one, so
 * the API is asked once for the address the visitor actually landed on.
 * That request enrols and applies any test that newly matches, and URL
 * goals are checked again. A test already applied on this document stays
 * applied until the next full load: it is not removed, not applied again,
 * and its view is not sent again. Its page JavaScript does not run again.
 * Send to GA4 still uses the same impression dedupe, so the combined check
 * does not send a second experience_impression for that address. The click
 * listener is the one already installed; a newly applied test adds its
 * goals to it. data-spa="off" on the snippet tag leaves tests and URL goals
 * on full loads only. Send to GA4 still follows the address in that case.
 * Signals page views follow the address too, including when data-spa is
 * off. A burst of address writes still collapses into one page view.
 * An ab_edit or preview address is not re-checked and is not tracked.
 * In the editor, pushState and replaceState keep ab_edit and token on the
 * address, so a single-page app that rewrites the URL does not close it.
 *
 * Selectors and applying changes live on PivitRuntime (also exported for tests).
 * The visual editor uses the same helpers, so a selector saved from the editor
 * is what visitors get. The bookmarklet uses them too when this snippet is on
 * the page. Preference is a stable id, then a data attribute, a name, a unique
 * class combination, then a semantic attribute such as aria-label or href.
 * A positional selector is only the shortest path that still matches this
 * element alone. It is watched until it matches. After that, a node inserted
 * in front does not take the change while the original is still on the page.
 * If that node is replaced (hydration, or a route change that draws the
 * screen again), the change is applied to the new node, up to a small cap.
 * Other selectors stay watched after the first match, so a later render is
 * updated once. The snippet's own DOM writes do not schedule another pass.
 * The page is not held blank for that wait.
 */
(function (root) {
  const ELEMENT_WAIT_MS = 4000;
  // A JavaScript condition is checked on DOM changes and on this poll.
  // Ten minutes is the longest a visit keeps being asked. Three throws in
  // a row stop the check. One console warning is written, and the page
  // keeps running.
  const JS_CONDITION_POLL_MS = 500;
  const JS_CONDITION_LIMIT_MS = 10 * 60 * 1000;
  const JS_CONDITION_ERROR_LIMIT = 3;
  // The live config is fetched on each page load and is not stored.
  const CONFIG_CACHE_MS = 0;
  // Hide from the anti-flicker class cannot last longer than this.
  const ANTI_FLICKER_MAX_MS = 3000;
  const JS_CONDITION_MAX = 500;
  // These sit above the early return. Node requires this file and never
  // reaches the browser boot, so a const declared later would still be
  // uninitialised when a test calls in.
  const compiledConditions = Object.create(null);
  const jsConditionLogged = Object.create(null);
  const pendingManual = Object.create(null);
  const manualListeners = [];
  // About a tenth of a second. A router that writes the address twice in
  // one turn, or a push followed at once by a replace, becomes one request.
  const SPA_DEBOUNCE_MS = 100;
  const ASSIGNMENT_PREFIX = '_ab_assign_';
  const api = buildPivitRuntime();
  const clickSeen = Object.create(null);
  const elementSeen = Object.create(null);
  const customSeen = Object.create(null);
  // Filled in once this file is running in a browser. Tests call the
  // exported helpers and never reach the page wiring below.
  let noteCustomEvent = function () {};
  let addCustomGoals = function () {};
  let customTracking = false;
  api.matchUrlGoal = matchUrlGoal;
  api.isSafeRegex = isSafeRegex;
  api.shouldCountUrlGoal = shouldCountUrlGoal;
  api.claimClick = claimClick;
  api.claimElement = claimElement;
  api.claimCustom = claimCustom;
  api.clickStorageKey = clickStorageKey;
  api.elementStorageKey = elementStorageKey;
  api.customStorageKey = customStorageKey;
  api.clickGoalsFrom = clickGoalsFrom;
  api.elementGoalsFrom = elementGoalsFrom;
  api.customGoalsFrom = customGoalsFrom;
  api.customGoalsFromExperiments = customGoalsFromExperiments;
  api.normaliseCustomEventName = normaliseCustomEventName;
  api.eventNameFromQueueItem = eventNameFromQueueItem;
  api.propsFromQueueItem = propsFromQueueItem;
  api.dataLayerEntryEventName = dataLayerEntryEventName;
  api.customPropertiesMatch = customPropertiesMatch;
  api.customEventMatches = customEventMatches;
  api.installPivitTracker = installPivitTracker;
  api.hookDataLayer = hookDataLayer;
  api.watchDataLayer = watchDataLayer;
  api.customTrackingAllowed = customTrackingAllowed;
  api.createElementWatcher = createElementWatcher;
  api.clickGoalElement = clickGoalElement;
  api.createClickTracker = createClickTracker;
  api.qaFlagFromSearch = qaFlagFromSearch;
  api.applyQaFlag = applyQaFlag;
  api.readQaFlag = readQaFlag;
  api.eventBody = eventBody;
  api.withQaQuery = withQaQuery;
  api.withSite = withSite;
  api.tagInstall = tagInstall;
  api.ELEMENT_WAIT_MS = ELEMENT_WAIT_MS;
  api.elementSelectorOf = elementSelectorOf;
  api.activationOf = activationOf;
  api.activationDelays = activationDelays;
  api.activationQuery = activationQuery;
  api.compileJsCondition = compileJsCondition;
  api.rememberManualActivation = rememberManualActivation;
  api.manualActivationSeen = manualActivationSeen;
  api.resetManualActivations = resetManualActivations;
  api.activationKeyFromQueueItem = activationKeyFromQueueItem;
  api.JS_CONDITION_POLL_MS = JS_CONDITION_POLL_MS;
  api.JS_CONDITION_LIMIT_MS = JS_CONDITION_LIMIT_MS;
  api.JS_CONDITION_ERROR_LIMIT = JS_CONDITION_ERROR_LIMIT;
  api.CONFIG_CACHE_MS = CONFIG_CACHE_MS;
  api.ANTI_FLICKER_MAX_MS = ANTI_FLICKER_MAX_MS;
  api.elementQuery = elementQuery;
  api.elementIsPresent = elementIsPresent;
  api.waitForElement = waitForElement;
  api.exposeWhenReady = exposeWhenReady;
  api.createActivationSession = createActivationSession;
  api.previewWaits = previewWaits;
  api.previewInfo = previewInfo;
  api.previewRefusalLine = previewRefusalLine;
  api.mayBucketExperiment = mayBucketExperiment;
  api.assignVariant = assignVariant;
  api.normaliseGa4MeasurementId = normaliseGa4MeasurementId;
  api.expVariantString = expVariantString;
  api.pageViewKey = pageViewKey;
  api.analyticsStorageState = analyticsStorageState;
  api.analyticsConsentAllows = analyticsConsentAllows;
  api.gtmOnPage = gtmOnPage;
  api.ga4Transport = ga4Transport;
  api.planExperienceImpressions = planExperienceImpressions;
  api.deliverExperienceImpression = deliverExperienceImpression;
  api.markImpressionsSent = markImpressionsSent;
  api.sendPlannedImpressions = sendPlannedImpressions;
  api.watchAnalyticsConsent = watchAnalyticsConsent;
  api.bindSpaRouteChanges = bindSpaRouteChanges;
  api.signalsConfigFrom = signalsConfigFrom;
  api.signalsPageviewBody = signalsPageviewBody;
  api.signalsKeepPageview = signalsKeepPageview;
  api.deliverSignalsPageview = deliverSignalsPageview;
  api.createSignalsReporter = createSignalsReporter;
  api.SPA_DEBOUNCE_MS = SPA_DEBOUNCE_MS;
  api.spaNavigationEnabled = spaNavigationEnabled;
  api.spaRecheckAllowed = spaRecheckAllowed;
  api.modeFromHref = modeFromHref;
  api.urlWithEditParams = urlWithEditParams;
  api.bindEditHistory = bindEditHistory;
  api.stepsNoteLabel = stepsNoteLabel;
  api.mountStepsNote = mountStepsNote;
  api.createRouteSession = createRouteSession;
  api.startSpaRecheck = startSpaRecheck;
  api.createNavigationGate = createNavigationGate;
  api.publicExperimentsUrl = publicExperimentsUrl;
  api.applyMatchingExperiments = applyMatchingExperiments;
  api.deliverNavigation = deliverNavigation;
  api.planUrlConversions = planUrlConversions;
  api.TEST_VISITOR_PREFIX = 'v_pt';
  api.QA_STORAGE_KEY = 'pivit_qa';
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.PivitRuntime = api;

  // Calls made before this file loads sit on window.pivit as an array.
  // The event name and its properties are remembered, and sent only after
  // a real visit is enrolled. Preview and the editor leave customTracking
  // false, so nothing is sent. A later goal can still match an earlier
  // payload, which is how confirmation counts when basket was already
  // on dataLayer. Fifty payloads is enough for a checkout and bounds a
  // page that pushes on a timer.
  const customEvents = [];
  const customGoalList = [];
  const customMemory = Object.create(null);
  function flushCustom(onlyName) {
    if (!customTracking) return;
    for (let i = 0; i < customGoalList.length; i++) {
      const goal = customGoalList[i];
      if (!goal) continue;
      if (onlyName && goal.event !== onlyName) continue;
      let matched = false;
      for (let k = 0; k < customEvents.length; k++) {
        const entry = customEvents[k];
        if (!customEventMatches(goal, entry)) continue;
        matched = true;
        break;
      }
      if (!matched) continue;
      if (!hasTrackingConsent()) return;
      if (!claimCustom(localStorage, goal.visitorId, goal.experimentId, goal.goalId, customMemory)) continue;
      sendEvent(goal.experimentId, goal.variantId, goal.visitorId, 'convert', goal.goalId);
    }
  }
  noteCustomEvent = function (name, props, source) {
    const clean = normaliseCustomEventName(name);
    if (!clean) return;
    customEvents.push({
      name: clean,
      props: plainCustomProps(props),
      source: source === 'dataLayer' ? 'dataLayer' : '',
    });
    if (customEvents.length > 50) customEvents.shift();
    flushCustom(clean);
  };
  addCustomGoals = function (list) {
    const adding = list || [];
    for (let i = 0; i < adding.length; i++) {
      const goal = adding[i];
      if (!goal || !goal.goalId || !goal.event) continue;
      let duplicate = false;
      for (let j = 0; j < customGoalList.length; j++) {
        const existing = customGoalList[j];
        if (existing.experimentId === goal.experimentId && existing.goalId === goal.goalId) {
          duplicate = true;
          break;
        }
      }
      if (!duplicate) customGoalList.push(goal);
    }
    flushCustom(null);
  };
  installPivitTracker(root, noteCustomEvent);

  // document.currentScript can be unreliable when a script is injected
  // dynamically by a tag manager (GTM, etc.) rather than parsed directly from
  // the page's HTML — fall back to finding it by its own src if needed.
  const scriptTag = document.currentScript || document.querySelector('script[src*="/snippet/ab.js"]');

  // data-site and data-api win. A tag manager that copies only src still
  // carries ?site= (and, if present, ?api=). With neither, the API is this
  // script's own origin, and a missing key stays the legacy account.
  const installed = tagInstall(scriptTag);
  const API_BASE = installed.apiBase;
  const SITE_KEY = installed.siteKey;
  const VISITOR_KEY = '_ab_visitor_id';
  let qaOn = false;
  const ga4Sent = Object.create(null);
  const ga4Gate = {};
  let ga4Config = null;
  let ga4Experiments = [];
  let ga4Reporting = false;
  // Page views for Signals. Off until an experiments response says the
  // site is on. A missing field leaves this empty, so nothing is sent.
  const signalsReporter = createSignalsReporter();
  // Bump when editor.js changes so a cached copy cannot keep the old variant.
  const EDITOR_VERSION = '20261113b';
  // Bump when device-preview.js changes so a cached shell cannot skip JavaScript.
  const DEVICE_PREVIEW_VERSION = '20261021a';

  // The first query value is the leftover. The last ab_edit or ab_preview is
  // the link the owner just opened.
  function lastQuery(params, name) {
    const values = params.getAll(name).filter((value) => value);
    return values.length ? values[values.length - 1] : null;
  }

  // Only these three open a device frame. Anything else is a normal preview.
  function previewDevice(value) {
    const name = String(value || '').toLowerCase();
    if (name === 'desktop' || name === 'tablet' || name === 'mobile') return name;
    return '';
  }

  // The shell covers this document. The framed copy of the page, without
  // pivit_device, is what applies the variant. Loaded only for a preview.
  function mountDevicePreview(device) {
    if (document.getElementById('pivit-device-shell')) return;
    const shell = document.createElement('div');
    shell.setAttribute('id', 'pivit-device-shell');
    shell.setAttribute('data-device', device);
    shell.style.position = 'fixed';
    shell.style.inset = '0';
    shell.style.zIndex = '2147483647';
    shell.style.background = '#e8eaef';
    (document.documentElement || document.body).appendChild(shell);
    const previous = document.querySelectorAll('script[data-pivit-device-preview]');
    for (let i = 0; i < previous.length; i++) previous[i].remove();
    const loader = document.createElement('script');
    loader.src = `${API_BASE}/snippet/device-preview.js?v=${DEVICE_PREVIEW_VERSION}`;
    loader.async = false;
    loader.setAttribute('data-pivit-device-preview', '1');
    loader.setAttribute('data-api', API_BASE);
    loader.setAttribute('data-device', device);
    document.head.appendChild(loader);
  }

  // The last ab_edit or ab_preview in the query wins, including a leftover
  // from an earlier test in the same address.
  function modeFromHref(href) {
    let params;
    try {
      params = new URL(href, 'https://pivitlab.invalid').searchParams;
    } catch (err) {
      return { type: null, variantId: null, token: null };
    }
    let mode = null;
    params.forEach(function (value, key) {
      if (!value) return;
      if (key === 'ab_edit') mode = { type: 'edit', variantId: value };
      else if (key === 'ab_preview') mode = { type: 'preview', variantId: value };
    });
    if (!mode) return { type: null, variantId: null, token: null };
    mode.token = mode.type === 'edit' ? lastQuery(params, 'token') : lastQuery(params, 'ab_preview_token');
    return mode;
  }

  function pageMode() {
    return modeFromHref(window.location.href);
  }

  function revealPage() {
    try {
      const rootEl = document.documentElement;
      if (rootEl && rootEl.classList && typeof rootEl.classList.remove === 'function') {
        rootEl.classList.remove('ab-hide');
      }
    } catch (err) { /* the original page must not stay hidden */ }
  }

  function armAntiFlickerRelease() {
    try {
      const id = setTimeout(revealPage, ANTI_FLICKER_MAX_MS);
      if (id && typeof id.unref === 'function') {
        try { id.unref(); } catch (err) { /* already a browser timer */ }
      }
      return id;
    } catch (err) {
      return null;
    }
  }

  function clearAntiFlickerRelease(id) {
    if (id == null) return;
    try { clearTimeout(id); } catch (err) { /* already gone */ }
  }

  // An archived test's edit or preview link does not open the editor and does
  // not apply the variant. The notice names the test and links to it.
  function showExpiredNotice(data) {
    if (document.getElementById('pivit-expired-link')) return;
    const payload = data || {};
    const test = payload.test || {};
    const variant = payload.variant || {};
    const banner = document.createElement('div');
    banner.id = 'pivit-expired-link';
    banner.setAttribute('role', 'status');
    banner.style.position = 'fixed';
    banner.style.top = '0';
    banner.style.left = '0';
    banner.style.right = '0';
    banner.style.zIndex = '2147483647';
    banner.style.background = '#fff8e8';
    banner.style.color = '#3f3420';
    banner.style.padding = '16px 20px';
    banner.style.fontFamily = '-apple-system, "Segoe UI", Roboto, sans-serif';
    banner.style.fontSize = '14px';
    banner.style.lineHeight = '1.45';
    banner.style.boxShadow = '0 2px 10px rgba(19,23,35,0.12)';

    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.style.marginBottom = '6px';
    title.textContent = payload.message || payload.error || 'This link has expired.';
    banner.appendChild(title);

    function line(label, value) {
      if (!value) return;
      const row = document.createElement('div');
      row.appendChild(document.createTextNode(label + ': '));
      const strong = document.createElement('strong');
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
      link.href = url;
      link.textContent = test.link_label || 'Open the test in pivitlab';
      link.style.display = 'inline-block';
      link.style.marginTop = '8px';
      link.style.color = '#4527d6';
      link.style.fontWeight = '650';
      banner.appendChild(link);
    }
    document.body.appendChild(banner);
  }

  // Checks known consent-management platforms for analytics/statistics/
  // performance consent — the category tracking tools like this fall under.
  // Returns true/false once a definite signal is found, or true if no CMP is
  // detected at all (nothing to gate on, so behavior is unchanged).
  function hasTrackingConsent() {
    // 1. Manual override always wins, if a site owner has set one explicitly —
    // e.g. for a custom banner not covered by the auto-detection below.
    if (typeof window.pivitConsent === 'boolean') return window.pivitConsent;

    // 2. Cookiebot — window.Cookiebot.consent.{necessary,preferences,statistics,marketing}
    if (window.Cookiebot && window.Cookiebot.consent) {
      return !!window.Cookiebot.consent.statistics;
    }

    // 3. OneTrust — window.OnetrustActiveGroups is a string like ",C0001,C0002,"
    // listing active category IDs. C0002 ("Performance Cookies") is OneTrust's
    // standard default template ID for analytics-type cookies; accounts on a
    // custom template may use different IDs, in which case this won't catch it
    // — use the manual override (1) instead for those.
    if (typeof window.OnetrustActiveGroups === 'string') {
      return window.OnetrustActiveGroups.indexOf('C0002') !== -1;
    }

    // 4. CookieYes — stores a `cookieyes-consent` cookie with comma-separated
    // key:value pairs, e.g. "...,analytics:yes,..." once a choice is made.
    const ckyCookie = document.cookie.split('; ').find((row) => row.indexOf('cookieyes-consent=') === 0);
    if (ckyCookie) {
      return ckyCookie.indexOf('analytics:yes') !== -1;
    }

    // No known CMP detected at all — nothing to gate on, so run as normal.
    return true;
  }

  function getVisitorId() {
    if (!hasTrackingConsent()) return '';
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id = 'v_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  }

  // Weight as a number. A string "50" must not be concatenated onto the running
  // total, which used to push almost every visitor into the last variant.
  function variantWeight(variant) {
    const n = Number(variant && variant.traffic_split);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n;
  }

  // FNV-1a, then a finaliser, so ids that differ by one character (including
  // v_pt…-1 and v_pt…-2, and experiment ids that share a prefix) do not land
  // in neighbouring buckets.
  function mixHash(text) {
    let h = 2166136261;
    const str = String(text);
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h >>>= 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return (h ^ (h >>> 16)) >>> 0;
  }

  // Bucket one visitor. The seed is the experiment id plus the visitor id.
  // The roll uses the full hash, not hash % weight, so a weight that does not
  // divide 2^32 does not favour the low buckets. Returns null when the weights
  // cannot place the visitor. It does not fall back to the first or last variant.
  function assignVariant(experiment, visitorId) {
    if (!experiment || visitorId == null || visitorId === '') return null;
    const variants = experiment.variants || [];
    const usable = [];
    for (let i = 0; i < variants.length; i++) {
      const variant = variants[i];
      const weight = variantWeight(variant);
      if (!variant || !variant.id || !(weight > 0)) continue;
      usable.push({ variant: variant, weight: weight });
    }
    if (!usable.length) return null;
    const total = usable.reduce((sum, item) => sum + item.weight, 0);
    if (!(total > 0)) return null;
    const hash = mixHash(String(experiment.id) + '\0' + String(visitorId));
    let roll = Math.floor((hash * total) / 4294967296);
    if (roll < 0) roll = 0;
    if (roll >= total) roll = total - 1;
    let cumulative = 0;
    for (let i = 0; i < usable.length; i++) {
      cumulative += usable[i].weight;
      if (roll < cumulative) return usable[i].variant;
    }
    return null;
  }

  // Sticky via localStorage. A visitor we cannot store is not reported, so the
  // server never keeps a variant the browser did not keep.
  function pickVariant(experiment, visitorId, storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    let stored = null;
    try { stored = store && store.getItem ? store.getItem(ASSIGNMENT_PREFIX + experiment.id) : null; } catch (e) { stored = null; }
    if (stored) {
      const match = (experiment.variants || []).find((v) => v.id === stored);
      if (match) return match;
    }

    const chosen = assignVariant(experiment, visitorId);
    if (!chosen || !chosen.id) return null;
    try {
      if (!store || !store.setItem) return null;
      store.setItem(ASSIGNMENT_PREFIX + experiment.id, chosen.id);
    } catch (e) {
      return null;
    }
    return chosen;
  }

  // One applier for the page so every variant shares a single observer.
  // Style, hide and delete on a non-positional selector become a <style>
  // rule (current and later matches, no per-element write). Text, HTML,
  // attributes and the structural types are applied to matches now and to
  // elements added later. A positional selector stays with the node it
  // matched. A replacement of that node, including after a route change, is
  // applied again, up to a small cap. A node inserted in front does not take
  // the change while the original is still there. A delete that matches
  // nothing stays on the watch so a late render and a route change can still
  // hide it, and so a preview can say the element never appeared.
  let pageApplier = null;
  const variantRevision = Object.create(null);
  function rememberContentRevision(variant) {
    if (!variant || variant.id == null) return;
    const n = Number(variant.content_revision);
    if (!Number.isInteger(n) || n < 1 || n > 1000000) return;
    variantRevision[String(variant.id)] = n;
  }

  function applyVariantChanges(variant, options) {
    if (!variant) return null;
    rememberContentRevision(variant);
    if (!pageApplier) {
      const applierOptions = {};
      if (options && options.preview) applierOptions.onMissed = showPreviewMiss;
      pageApplier = api.createApplier(document, applierOptions);
    }
    return pageApplier.applyAll(variant.changes || [], variant.id || 'variant');
  }

  // A route change can render the element this page gave up on. The same
  // applier tries again, and a positional change whose node was replaced
  // is applied to the new node. A node that is still on the page is left
  // as it is, so the change is not written a second time.
  function rewatchPendingChanges() {
    if (pageApplier && typeof pageApplier.rewatchUnmatched === 'function') {
      pageApplier.rewatchUnmatched();
    }
  }

  // A short queue. A failed send is tried once more, then dropped. Nothing
  // is written to the console: a down API must not spam the visitor's page.
  const pendingEvents = [];
  let eventRetryTimer = null;

  function trackingAllowed() {
    try { return hasTrackingConsent(); }
    catch (err) { return false; }
  }

  function deliverEventBody(body) {
    try {
      if (typeof navigator !== 'undefined' && navigator && typeof navigator.sendBeacon === 'function') {
        return navigator.sendBeacon(API_BASE + '/api/event', new Blob([body], { type: 'application/json' })) !== false;
      }
    } catch (err) {
      return false;
    }
    try {
      if (typeof fetch === 'function') {
        Promise.resolve(fetch(API_BASE + '/api/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body,
          keepalive: true,
        })).catch(function () {});
        return true;
      }
    } catch (err) {
      return false;
    }
    return false;
  }

  function flushPendingEvents() {
    if (!trackingAllowed()) {
      pendingEvents.length = 0;
      return;
    }
    let steps = 0;
    while (pendingEvents.length && steps < 30) {
      steps += 1;
      const item = pendingEvents[0];
      let sent = false;
      try { sent = deliverEventBody(item.body); }
      catch (err) { sent = false; }
      if (sent) {
        pendingEvents.shift();
        continue;
      }
      item.tries += 1;
      if (item.tries >= 2) {
        pendingEvents.shift();
        continue;
      }
      if (eventRetryTimer == null) {
        try {
          eventRetryTimer = setTimeout(function () {
            eventRetryTimer = null;
            try { flushPendingEvents(); } catch (err) { /* drop the rest quietly */ }
          }, 1000);
          if (eventRetryTimer && typeof eventRetryTimer.unref === 'function') {
            try { eventRetryTimer.unref(); } catch (err) { /* browser timer */ }
          }
        } catch (err) {
          pendingEvents.shift();
        }
      }
      return;
    }
  }

  function sendEvent(experimentId, variantId, visitorId, eventType, goalId, changeApplied) {
    if (!trackingAllowed()) return;
    // is_test is a JSON field. sendBeacon cannot set X-Pivit-Test, and the
    // field is omitted for real visitors so their body stays the same.
    // change_applied is only set for a view that had element changes to check.
    const fields = {
      experiment_id: experimentId,
      variant_id: variantId,
      visitor_id: visitorId,
      event_type: eventType,
      goal_id: goalId || null,
    };
    if (eventType === 'view' && (changeApplied === true || changeApplied === false)) {
      fields.change_applied = changeApplied;
    }
    const remembered = variantRevision[String(variantId)];
    if (remembered) fields.content_revision = remembered;
    if (SITE_KEY) fields.site = SITE_KEY;
    let body;
    try { body = JSON.stringify(api.eventBody(fields, qaOn)); }
    catch (err) { return; }
    pendingEvents.push({ body: body, tries: 0 });
    if (pendingEvents.length > 20) pendingEvents.shift();
    try { flushPendingEvents(); } catch (err) { /* the event is dropped */ }
  }

  // Experiment goals apply to every variant. An empty list means this test
  // still keeps a different list on each variant — use that variant's goals.
  function goalsFor(experiment, variant) {
    if (experiment && experiment.goals && experiment.goals.length) return experiment.goals;
    return (variant && variant.goals) || [];
  }

  // One document listener for every click goal enrolled on this page.
  // The selector is checked at click time, so a node that was not in the
  // document yet still counts, and so does a node a later render swapped in.
  // Binding each match as it appeared would miss a click in that same turn,
  // and would drop the goal when the node was replaced. Capture runs before
  // the page's own handler, which may remove the button or follow a link.
  // The event is left alone, so that still happens. claimClick keeps a
  // single beacon per visitor per goal.
  let pageClickTracker = null;
  let pageElementWatcher = null;
  function wireConversionTracking(experimentId, variantId, visitorId, goals, datalayer) {
    const context = {
      experimentId: experimentId,
      variantId: variantId,
      visitorId: visitorId,
      datalayer: datalayer !== false,
    };
    const list = clickGoalsFrom(goals, context);
    if (list.length) {
      if (!pageClickTracker) {
        pageClickTracker = createClickTracker(document, {
          claim: function (goal) {
            if (!trackingAllowed()) return false;
            return claimClick(localStorage, goal.visitorId, goal.experimentId, goal.goalId);
          },
          send: function (goal) {
            if (!trackingAllowed()) return;
            sendEvent(goal.experimentId, goal.variantId, goal.visitorId, 'convert', goal.goalId);
          },
        });
      }
      pageClickTracker.track(list);
    }
    // The visitor is already in the test. Watch until the element appears,
    // including a render that does not change the address, then disconnect.
    // claimElement is the same once-per-visitor record as a click, on its
    // own key, so a repeat visit does not send a second conversion.
    addCustomGoals(customGoalsFrom(goals, context));
    const elements = elementGoalsFrom(goals, context);
    if (!elements.length) return;
    if (!pageElementWatcher) {
      pageElementWatcher = createElementWatcher(document, {
        claim: function (goal) {
          if (!trackingAllowed()) return false;
          return claimElement(localStorage, goal.visitorId, goal.experimentId, goal.goalId);
        },
        send: function (goal) {
          if (!trackingAllowed()) return;
          sendEvent(goal.experimentId, goal.variantId, goal.visitorId, 'convert', goal.goalId);
        },
      });
    }
    pageElementWatcher.watch(elements);
  }

  // A URL goal must not convert on the page view that first enrolled the
  // visitor. Landing on the goal page and being bucketed in the same load
  // would otherwise count as an instant conversion. A later page view still
  // counts. Click goals on the enrolment page are unchanged.
  function shouldCountUrlGoal(experimentId, enrolledThisView) {
    if (!experimentId) return false;
    if (!enrolledThisView) return true;
    if (typeof enrolledThisView.has === 'function' && enrolledThisView.has(experimentId)) return false;
    if (enrolledThisView[experimentId]) return false;
    return true;
  }

  // "Visited a URL" goals can't be wired up as a click listener on the page the
  // experiment runs on, because the goal page (e.g. /thank-you) is often a
  // completely different page. On a full load, and again when a single-page
  // app changes the address, check every experiment this visitor has been
  // assigned to (found via localStorage) against that address, and fire a
  // conversion once per goal if it matches.
  function planUrlConversions(experiments, assignments, href, enrolledThisView) {
    const assigned = assignments || {};
    const out = [];
    (experiments || []).forEach((experiment) => {
      if (!experiment || !shouldCountUrlGoal(experiment.id, enrolledThisView)) return;
      const variantId = assigned[experiment.id];
      const variant = (experiment.variants || []).find((v) => v.id === variantId);
      if (!variant) return;
      goalsFor(experiment, variant).forEach((goal) => {
        if (goal.type !== 'url' || !goal.url_match) return;
        if (!matchUrlGoal(goal.url_match, href, goal.match || 'contains')) return;
        const goalId = goal.id || goal.url_match;
        out.push({
          experimentId: experiment.id,
          variantId: variantId,
          goalId: goalId,
          key: '_ab_converted_' + experiment.id + '_' + goalId,
        });
      });
    });
    return out;
  }

  async function checkUrlGoals(visitorId, enrolledThisView, href) {
    if (!trackingAllowed()) return;
    const assignments = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.indexOf(ASSIGNMENT_PREFIX) === 0) {
        assignments[key.slice(ASSIGNMENT_PREFIX.length)] = localStorage.getItem(key);
      }
    }
    const experimentIds = Object.keys(assignments);
    if (experimentIds.length === 0) return;

    const pageHref = href || (window.location && window.location.href) || '';
    try {
      const res = await fetch(api.withQaQuery(api.withSite(`${API_BASE}/api/experiments/by-ids?ids=${experimentIds.join(',')}`, SITE_KEY), qaOn));
      const data = await res.json();
      // The visitor may have moved on while this request was in flight. The
      // navigation that is current now checks that address itself.
      if (pageViewKey(window.location.href) !== pageViewKey(pageHref)) return;
      const planned = planUrlConversions(data.experiments, assignments, pageHref, enrolledThisView);
      planned.forEach((item) => {
        if (!trackingAllowed()) return;
        if (localStorage.getItem(item.key)) return; // only count once per visitor per goal
        localStorage.setItem(item.key, '1');
        sendEvent(item.experimentId, item.variantId, visitorId, 'convert', item.goalId);
      });
      addCustomGoals(customGoalsFromExperiments(data.experiments, assignments, visitorId));
    } catch (err) { /* a failed goal check is dropped, with no console noise */ }
  }

  function elementSelectorOf(experiment) {
    const raw = experiment && experiment.element_selector;
    return typeof raw === 'string' ? raw.trim() : '';
  }

  // page_load is the default, including a payload from before this field
  // existed. element with an empty selector does not run: it must not fall
  // through to counting every visitor. js_condition and manual do not fall
  // through either. The manual key is the experiment id.
  function activationOf(experiment) {
    const raw = experiment && experiment.activation_type;
    const value = experiment && typeof experiment.activation_value === 'string'
      ? experiment.activation_value.trim()
      : '';
    if (raw === 'element') return { type: 'element', selector: value };
    if (raw === 'js_condition') return { type: 'js_condition', expression: value };
    if (raw === 'manual') {
      const id = experiment && experiment.id != null ? String(experiment.id).trim() : '';
      return { type: 'manual', key: id };
    }
    return { type: 'page_load', selector: '' };
  }

  function activationDelays(experiment) {
    const type = activationOf(experiment).type;
    return type === 'element' || type === 'js_condition' || type === 'manual';
  }

  function logJsConditionOnce(key, message, err) {
    const id = String(key || message || 'js');
    if (jsConditionLogged[id]) return;
    jsConditionLogged[id] = true;
    try {
      if (typeof console !== 'undefined' && console.warn) console.warn(message, err || '');
    } catch (logErr) { /* a console failure must not break the page */ }
  }
  function compileJsCondition(source) {
    const text = typeof source === 'string' ? source.trim() : '';
    if (!text || text.length > JS_CONDITION_MAX || /[\u0000-\u001f]/.test(text)) {
      return { ok: false, reason: 'invalid' };
    }
    if (Object.prototype.hasOwnProperty.call(compiledConditions, text)) return compiledConditions[text];
    let fn;
    try {
      // Sloppy on purpose, so a bare name such as checkout resolves on the
      // page. The same new Function shape as page JavaScript. It is not run
      // until the check below, and a throw there is caught.
      fn = new Function('window', 'document', 'return (' + text + ');');
    } catch (err) {
      const failed = { ok: false, reason: 'syntax', error: err };
      compiledConditions[text] = failed;
      logJsConditionOnce(text, '[ab] JavaScript condition stopped. It could not be read, so this test will not run.', err);
      return failed;
    }
    const compiled = { ok: true, fn: fn };
    compiledConditions[text] = compiled;
    return compiled;
  }
  function readJsCondition(fn, win, doc) {
    try {
      return { ok: true, value: !!fn(win || {}, doc) };
    } catch (err) {
      return { ok: false, error: err };
    }
  }

  function manualKey(value) {
    if (typeof value !== 'string') return '';
    const id = value.trim().toLowerCase();
    if (!id || id.length > 80) return '';
    return id;
  }
  function rememberManualActivation(key) {
    const id = manualKey(key);
    if (!id) return '';
    pendingManual[id] = true;
    const pending = manualListeners.slice();
    for (let i = 0; i < pending.length; i++) {
      try { pending[i](id); }
      catch (err) { /* a listener must not break the page */ }
    }
    return id;
  }
  function manualActivationSeen(key) {
    const id = manualKey(key);
    return !!(id && pendingManual[id]);
  }
  function resetManualActivations() {
    Object.keys(pendingManual).forEach(function (id) { delete pendingManual[id]; });
    manualListeners.length = 0;
  }
  function onManualActivation(fn) {
    manualListeners.push(fn);
    return function () {
      const index = manualListeners.indexOf(fn);
      if (index !== -1) manualListeners.splice(index, 1);
    };
  }

  // present when the test may start. missing when a watch should continue.
  // invalid when a selector cannot be queried. page_load only looks at
  // element_selector, which is what tests already do. An element start
  // looks only at activation_value. A leftover element_selector must not
  // keep the visitor unassigned.
  function activationQuery(doc, experiment) {
    const activation = activationOf(experiment);
    if (activation.type === 'js_condition' || activation.type === 'manual') {
      return delayedActivationQuery(doc, experiment, activation);
    }
    if (activation.type === 'element') {
      if (!activation.selector) return { state: 'invalid', selector: '' };
      return elementQuery(doc, activation.selector);
    }
    return elementQuery(doc, elementSelectorOf(experiment));
  }

  // present once the start has happened and element_selector, when set, is
  // on the page. A throw is missing, not invalid, so a later check can still
  // succeed. An unreadable expression is invalid and does not run the test.
  function delayedActivationQuery(doc, experiment, activation) {
    if (activation.type === 'manual') {
      if (!activation.key || !manualActivationSeen(activation.key)) {
        return { state: 'missing', selector: activation.key || '' };
      }
    } else {
      const compiled = compileJsCondition(activation.expression);
      if (!compiled.ok) return { state: 'invalid', selector: '' };
      const win = typeof window !== 'undefined' ? window : globalThis;
      const read = readJsCondition(compiled.fn, win, doc);
      if (!read.ok || !read.value) return { state: 'missing', selector: '' };
    }
    const extra = elementQuery(doc, elementSelectorOf(experiment));
    if (extra.state === 'none') {
      return { state: 'present', selector: activation.type === 'manual' ? activation.key : '' };
    }
    return extra;
  }

  // none: no selector, so the URL rule is enough.
  // present: the element is already in the document.
  // missing: not yet, and a wait may still find it.
  // invalid: querySelector threw, so the test must not run.
  function elementQuery(doc, selector) {
    const sel = typeof selector === 'string' ? selector.trim() : '';
    if (!sel) return { state: 'none', selector: '' };
    try {
      const node = doc && doc.querySelector ? doc.querySelector(sel) : null;
      return { state: node ? 'present' : 'missing', selector: sel };
    } catch (err) {
      return { state: 'invalid', selector: sel };
    }
  }

  function elementIsPresent(doc, selector) {
    const query = elementQuery(doc, selector);
    return query.state === 'none' || query.state === 'present';
  }

  // Resolves when the element is there, or when the wait gives up.
  // An empty selector resolves immediately as found. An invalid selector
  // resolves immediately as not found, with no observer and no timer.
  function waitForElement(doc, selector, options) {
    const opts = options || {};
    const timeoutMs = opts.timeoutMs == null ? ELEMENT_WAIT_MS : opts.timeoutMs;
    const Observer = opts.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    const setTimer = opts.setTimer || function (fn, ms) { return setTimeout(fn, ms); };
    const clearTimer = opts.clearTimer || function (id) { clearTimeout(id); };
    const sel = typeof selector === 'string' ? selector.trim() : '';

    return new Promise(function (resolve) {
      const first = elementQuery(doc, sel);
      if (first.state === 'none') {
        resolve({ found: true, reason: 'none' });
        return;
      }
      if (first.state === 'present') {
        resolve({ found: true, reason: 'present' });
        return;
      }
      if (first.state === 'invalid') {
        resolve({ found: false, reason: 'invalid' });
        return;
      }

      let settled = false;
      let observer = null;
      let timer = null;
      function finish(found, reason) {
        if (settled) return;
        settled = true;
        if (observer) {
          try { observer.disconnect(); } catch (err) { /* already gone */ }
        }
        if (timer != null) clearTimer(timer);
        resolve({ found: found, reason: reason });
      }
      function look(reason) {
        const query = elementQuery(doc, sel);
        if (query.state === 'present') finish(true, reason);
        else if (query.state === 'invalid') finish(false, 'invalid');
      }

      if (Observer && doc) {
        try {
          observer = new Observer(function () { look('appeared'); });
          const target = doc.documentElement || doc.body || doc;
          if (target) observer.observe(target, { childList: true, subtree: true });
        } catch (err) {
          observer = null;
        }
      }
      timer = setTimer(function () {
        look('appeared');
        if (!settled) finish(false, 'timeout');
      }, timeoutMs);
    });
  }

  // Watches until the activation selector is in the document, and until
  // element_selector is too when that rule is set. There is no timer: the
  // watch lasts for the visit. An invalid selector resolves immediately.
  // hold.disconnect stops the observer, for a route change.
  function waitForActivation(doc, activationSelector, elementSelector, options) {
    const opts = options || {};
    const act = typeof activationSelector === 'string' ? activationSelector.trim() : '';
    const extra = typeof elementSelector === 'string' ? elementSelector.trim() : '';
    if (!act) return Promise.resolve({ found: false, reason: 'invalid', selector: '' });
    const selectors = extra && extra !== act ? [act, extra] : [act];

    function combined() {
      let missing = '';
      for (let i = 0; i < selectors.length; i++) {
        const query = elementQuery(doc, selectors[i]);
        if (query.state === 'invalid') return { found: false, reason: 'invalid', selector: query.selector };
        if (query.state === 'missing') missing = query.selector;
      }
      if (missing) return { found: false, reason: 'missing', selector: missing };
      return { found: true, reason: 'present', selector: act };
    }

    const first = combined();
    if (first.found || first.reason === 'invalid') return Promise.resolve(first);

    const Observer = opts.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    return new Promise(function (resolve) {
      let settled = false;
      let observer = null;
      function finish(result) {
        if (settled) return;
        settled = true;
        if (observer) {
          try { observer.disconnect(); } catch (err) { /* already gone */ }
        }
        resolve(result);
      }
      function look(reason) {
        if (typeof opts.isStale === 'function' && opts.isStale()) {
          finish({ found: false, reason: 'stale', selector: act });
          return;
        }
        const query = combined();
        if (query.found) finish({ found: true, reason: reason, selector: act });
        else if (query.reason === 'invalid') finish(query);
      }
      if (opts.hold) {
        opts.hold.disconnect = function () {
          finish({ found: false, reason: 'stale', selector: act });
        };
      }
      if (Observer && doc) {
        try {
          observer = new Observer(function () { look('appeared'); });
          const target = doc.documentElement || doc.body || doc;
          if (target) observer.observe(target, { childList: true, subtree: true });
        } catch (err) {
          observer = null;
        }
      }
      if (!observer) finish({ found: false, reason: 'unavailable', selector: act });
    });
  }

  function clearHandle(clear, id) {
    if (id == null || typeof clear !== 'function') return;
    try { clear(id); } catch (err) { /* already cleared */ }
  }

  // A timer must not keep a test process alive, and must not throw if the
  // browser has no unref.
  function armTimer(set, fn, ms) {
    let id = null;
    try { id = set(fn, ms); } catch (err) { return null; }
    if (id && typeof id.unref === 'function') {
      try { id.unref(); } catch (err) { /* browsers have no unref */ }
    }
    return id;
  }

  // Checks the expression on DOM changes and every 500 milliseconds, for up
  // to 10 minutes. A throw is caught. Three in a row stop the check and log
  // once. The promise always settles. It does not reject.
  function waitForJsCondition(doc, expression, elementSelector, options) {
    const opts = options || {};
    const compiled = compileJsCondition(expression);
    if (!compiled.ok) return Promise.resolve({ found: false, reason: 'invalid' });
    const extra = typeof elementSelector === 'string' ? elementSelector.trim() : '';
    const win = opts.window || (typeof window !== 'undefined' ? window : globalThis);
    const setIntervalFn = opts.setInterval || function (fn, ms) { return setInterval(fn, ms); };
    const clearIntervalFn = opts.clearInterval || function (id) { clearInterval(id); };
    const setTimer = opts.setTimer || function (fn, ms) { return setTimeout(fn, ms); };
    const clearTimer = opts.clearTimer || function (id) { clearTimeout(id); };
    const Observer = opts.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    const log = opts.log || function (message, err) { logJsConditionOnce(expression, message, err); };

    function ready() {
      const read = readJsCondition(compiled.fn, win, doc);
      if (!read.ok) return { found: false, reason: 'error', error: read.error };
      if (!read.value) return { found: false, reason: 'missing' };
      const query = elementQuery(doc, extra);
      if (query.state === 'invalid') return { found: false, reason: 'invalid', stop: true };
      if (query.state === 'missing') return { found: false, reason: 'missing' };
      return { found: true, reason: 'condition' };
    }

    const first = ready();
    if (first.found || first.stop) return Promise.resolve(first);
    if (first.reason === 'error') {
      // Counted again inside the watch, so the first failure is not lost
      // when the caller also checked before arming the watch.
    }

    return new Promise(function (resolve) {
      let settled = false;
      let observer = null;
      let interval = null;
      let timer = null;
      let errors = 0;
      let logged = false;
      function finish(result) {
        if (settled) return;
        settled = true;
        if (observer) {
          try { observer.disconnect(); } catch (err) { /* already gone */ }
        }
        clearHandle(clearIntervalFn, interval);
        clearHandle(clearTimer, timer);
        resolve(result);
      }
      function fail(err) {
        if (logged) {
          finish({ found: false, reason: 'errors' });
          return;
        }
        logged = true;
        try {
          log('[ab] JavaScript condition stopped after repeated errors. This test will not run.', err);
        } catch (logErr) { /* the page still runs */ }
        finish({ found: false, reason: 'errors' });
      }
      function look() {
        if (settled) return;
        try {
          if (typeof opts.isStale === 'function' && opts.isStale()) {
            finish({ found: false, reason: 'stale' });
            return;
          }
          const query = ready();
          if (query.found) finish(query);
          else if (query.stop || query.reason === 'invalid') finish(query);
          else if (query.reason === 'error') {
            errors += 1;
            if (errors >= JS_CONDITION_ERROR_LIMIT) fail(query.error);
          } else {
            errors = 0;
          }
        } catch (err) {
          errors += 1;
          if (errors >= JS_CONDITION_ERROR_LIMIT) fail(err);
        }
      }
      if (opts.hold) {
        opts.hold.disconnect = function () {
          finish({ found: false, reason: 'stale' });
        };
      }
      if (Observer && doc) {
        try {
          observer = new Observer(function () { look(); });
          const target = doc.documentElement || doc.body || doc;
          if (target) observer.observe(target, { childList: true, subtree: true, attributes: true });
        } catch (err) {
          observer = null;
        }
      }
      interval = armTimer(setIntervalFn, look, JS_CONDITION_POLL_MS);
      timer = armTimer(setTimer, function () {
        finish({ found: false, reason: 'timeout' });
      }, JS_CONDITION_LIMIT_MS);
      if (first.reason === 'error') {
        errors = 1;
      }
    });
  }

  // Resolves when pivit.activate has been called for this test's key, and
  // element_selector is on the page when that rule is set. There is no
  // ten-minute limit. Leaving the address disconnects the watch.
  function waitForManual(doc, key, elementSelector, options) {
    const opts = options || {};
    const id = typeof key === 'string' ? key.trim() : '';
    const extra = typeof elementSelector === 'string' ? elementSelector.trim() : '';
    if (!id) return Promise.resolve({ found: false, reason: 'invalid', selector: '' });
    const Observer = opts.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);

    function ready() {
      if (typeof opts.isStale === 'function' && opts.isStale()) {
        return { found: false, reason: 'stale', selector: id, stop: true };
      }
      if (!manualActivationSeen(id)) return { found: false, reason: 'missing', selector: id };
      const query = elementQuery(doc, extra);
      if (query.state === 'invalid') return { found: false, reason: 'invalid', selector: query.selector, stop: true };
      if (query.state === 'missing') return { found: false, reason: 'missing', selector: id };
      return { found: true, reason: 'activated', selector: id };
    }

    const first = ready();
    if (first.found || first.stop) return Promise.resolve(first);

    return new Promise(function (resolve) {
      let settled = false;
      let observer = null;
      let unlisten = null;
      function finish(result) {
        if (settled) return;
        settled = true;
        if (observer) {
          try { observer.disconnect(); } catch (err) { /* already gone */ }
        }
        if (typeof unlisten === 'function') {
          try { unlisten(); } catch (err) { /* already gone */ }
        }
        resolve(result);
      }
      function look() {
        if (settled) return;
        try {
          const query = ready();
          if (query.found || query.stop) finish(query);
        } catch (err) { /* a later call can still start the test */ }
      }
      if (opts.hold) {
        opts.hold.disconnect = function () {
          finish({ found: false, reason: 'stale', selector: id });
        };
      }
      try { unlisten = onManualActivation(look); }
      catch (err) { unlisten = null; }
      if (Observer && doc) {
        try {
          observer = new Observer(function () { look(); });
          const target = doc.documentElement || doc.body || doc;
          if (target) observer.observe(target, { childList: true, subtree: true });
        } catch (err) {
          observer = null;
        }
      }
    });
  }

  // onExpose is the bucket: assignment, DOM changes, and the view. It is
  // not called when the start never happens. page_load uses the four
  // second element_selector wait. An element start waits for the visit.
  // A JavaScript condition waits up to 10 minutes. Manual waits for the call.
  function exposeWhenReady(experiment, deps) {
    const d = deps || {};
    const activation = activationOf(experiment);
    if (activation.type === 'element') {
      return waitForActivation(d.document, activation.selector, '', d).then(function (gate) {
        if (!gate.found) return { exposed: false, reason: gate.reason, selector: gate.selector || activation.selector };
        if (typeof d.isStale === 'function' && d.isStale()) {
          return { exposed: false, reason: 'stale', selector: activation.selector };
        }
        if (typeof d.onExpose === 'function') d.onExpose(experiment);
        return { exposed: true, reason: gate.reason, selector: activation.selector };
      });
    }
    if (activation.type === 'js_condition') {
      return waitForJsCondition(d.document, activation.expression, elementSelectorOf(experiment), d).then(function (gate) {
        if (!gate.found) return { exposed: false, reason: gate.reason };
        if (typeof d.isStale === 'function' && d.isStale()) return { exposed: false, reason: 'stale' };
        if (typeof d.onExpose === 'function') d.onExpose(experiment);
        return { exposed: true, reason: gate.reason };
      });
    }
    if (activation.type === 'manual') {
      return waitForManual(d.document, activation.key, elementSelectorOf(experiment), d).then(function (gate) {
        if (!gate.found) return { exposed: false, reason: gate.reason, selector: gate.selector || activation.key };
        if (typeof d.isStale === 'function' && d.isStale()) {
          return { exposed: false, reason: 'stale', selector: activation.key };
        }
        if (typeof d.onExpose === 'function') d.onExpose(experiment);
        return { exposed: true, reason: gate.reason, selector: activation.key };
      });
    }
    const selector = elementSelectorOf(experiment);
    return waitForElement(d.document, selector, d).then(function (gate) {
      if (!gate.found) return { exposed: false, reason: gate.reason, selector: selector };
      if (typeof d.onExpose === 'function') d.onExpose(experiment);
      return { exposed: true, reason: gate.reason, selector: selector };
    });
  }

  // One watch per experiment. A later arm, or retain() dropping the id,
  // disconnects the previous observer so a route change cannot assign late.
  function createActivationSession() {
    const cancels = Object.create(null);
    return {
      retain: function (keep) {
        const ids = keep || {};
        Object.keys(cancels).forEach(function (id) {
          if (!ids[id]) {
            cancels[id]();
            delete cancels[id];
          }
        });
      },
      arm: function (experiment, context) {
        const ctx = context || {};
        const id = experiment && experiment.id;
        if (id == null || id === '') return;
        if (cancels[id]) cancels[id]();
        let cancelled = false;
        const hold = {};
        cancels[id] = function () {
          cancelled = true;
          if (typeof hold.disconnect === 'function') hold.disconnect();
        };
        const pageKey = pageViewKey(ctx.href || '');
        api.exposeWhenReady(experiment, {
          document: ctx.document,
          MutationObserver: ctx.MutationObserver,
          hold: hold,
          isStale: function () { return cancelled; },
          onExpose: function () {
            if (cancelled) return;
            let current = ctx.href || '';
            if (typeof ctx.currentHref === 'function') {
              try { current = ctx.currentHref(); } catch (err) { return; }
            }
            if (pageViewKey(current) !== pageKey) return;
            if (typeof ctx.onExpose === 'function') ctx.onExpose(experiment);
          },
        }).catch(function () { /* a later address can still watch */ });
      },
    };
  }

  // Preview does not wait for an element start, and it does not wait for a
  // leftover element_selector on that start either. The older element rule
  // still waits about four seconds when the test starts on page load.
  function previewWaits(experiment) {
    const activation = activationOf(experiment);
    if (activation.type === 'element') {
      return { activation: true, selector: '', waitForElementRule: false };
    }
    const selector = elementSelectorOf(experiment);
    return {
      activation: activationDelays(experiment),
      selector: selector,
      waitForElementRule: !!selector,
    };
  }

  // A demo test never buckets a real visitor. Test traffic is pivit_qa or a
  // visitor id that starts with v_pt. Live tests are unchanged.
  function mayBucketExperiment(experiment, visitorId, qaOn) {
    if (!experiment || experiment.test_type !== 'demo') return true;
    if (qaOn) return true;
    return typeof visitorId === 'string' && visitorId.indexOf('v_pt') === 0;
  }

  function previewInfo(experiment, variant, gate) {
    const variantName = variant && variant.name ? variant.name : '';
    const experimentName = experiment && experiment.name ? experiment.name : '';
    const activation = activationOf(experiment);
    const selector = activation.type === 'element' ? '' : elementSelectorOf(experiment);
    const found = !gate || gate.found !== false;
    if (selector && !found) {
      return '[ab] preview mode — not showing variant "' + variantName + '" for experiment "' + experimentName
        + '". This page has no element matching "' + selector + '", so nothing is applied. No events are being logged.';
    }
    if (activation.type === 'element' && activation.selector) {
      let message = '[ab] preview mode — showing variant "' + variantName + '" for experiment "' + experimentName + '". ';
      if (selector) message += 'It runs only when "' + selector + '" is on the page. ';
      return message + 'Live visitors are counted only once "' + activation.selector
        + '" appears. This preview shows the variant now, without waiting. No events are being logged.';
    }
    if (activation.type === 'js_condition') {
      let message = '[ab] preview mode — showing variant "' + variantName + '" for experiment "' + experimentName + '". ';
      if (selector) message += 'It runs only when "' + selector + '" is on the page. ';
      return message + 'Live visitors are counted only once the JavaScript condition is true. This preview shows the variant now, without waiting. No events are being logged.';
    }
    if (activation.type === 'manual') {
      let message = '[ab] preview mode — showing variant "' + variantName + '" for experiment "' + experimentName + '". ';
      if (selector) message += 'It runs only when "' + selector + '" is on the page. ';
      return message + 'Live visitors are counted only once the page calls pivit.activate. This preview shows the variant now, without waiting. No events are being logged.';
    }
    if (selector) {
      return '[ab] preview mode — showing variant "' + variantName + '" for experiment "' + experimentName
        + '". It runs only when "' + selector + '" is on the page. No events are being logged.';
    }
    return '[ab] preview mode — showing variant "' + variantName + '" for experiment "' + experimentName
      + '". No events are being logged.';
  }

  function previewRefusalLine(refusal) {
    const message = refusal && typeof refusal.message === 'string' && refusal.message
      ? refusal.message
      : 'This preview was not applied, so the original page is showing.';
    return '[ab] preview mode — ' + message;
  }

  function mountPreviewNotice(id, message) {
    let banner = document.getElementById(id);
    if (!banner) {
      banner = document.createElement('div');
      banner.id = id;
      banner.setAttribute('role', 'status');
      banner.style.position = 'fixed';
      banner.style.top = '0';
      banner.style.left = '0';
      banner.style.right = '0';
      banner.style.zIndex = '2147483646';
      banner.style.background = '#fff8e8';
      banner.style.color = '#3f3420';
      banner.style.padding = '16px 20px';
      banner.style.fontFamily = '-apple-system, "Segoe UI", Roboto, sans-serif';
      banner.style.fontSize = '16px';
      banner.style.fontWeight = '650';
      banner.style.lineHeight = '1.45';
      banner.style.boxShadow = '0 2px 10px rgba(19,23,35,0.12)';
      const parent = document.body || document.documentElement;
      if (parent) parent.appendChild(banner);
    }
    banner.textContent = message;
    return banner;
  }

  function showPreviewRefusal(refusal) {
    if (document.getElementById('pivit-preview-refused')) return;
    const message = (refusal && refusal.message)
      ? refusal.message
      : 'This preview was not applied, so the original page is showing.';
    mountPreviewNotice('pivit-preview-refused', message);
  }

  const previewMissedSelectors = [];
  function showPreviewMiss(change) {
    const selector = change && change.selector ? String(change.selector) : '';
    if (selector && previewMissedSelectors.indexOf(selector) === -1) previewMissedSelectors.push(selector);
    const message = api.previewMissMessage(previewMissedSelectors);
    if (typeof console !== 'undefined' && console.warn) console.warn('[ab] preview mode — ' + message);
    mountPreviewNotice('pivit-preview-missed', message);
  }

  function previewVariant(experiments, preview) {
    if (!preview || !preview.variant_id) return null;
    const list = experiments || [];
    let experiment = preview.experiment_id
      ? list.find((item) => item.id === preview.experiment_id)
      : null;
    if (!experiment) {
      const owners = list.filter((item) => (item.variants || []).some((variant) => variant.id === preview.variant_id));
      experiment = owners.length === 1 ? owners[0] : null;
    }
    if (!experiment) return null;
    const variant = (experiment.variants || []).find((item) => item.id === preview.variant_id);
    return variant ? { experiment, variant } : null;
  }

  function rememberPublicGa4(data) {
    const ga4 = data && data.ga4;
    const id = ga4 && normaliseGa4MeasurementId(ga4.measurement_id);
    ga4Config = id ? { measurement_id: id } : null;
    if (data && Array.isArray(data.experiments)) ga4Experiments = data.experiments;
  }

  function visitorLooksLikeTest() {
    let visitorId = '';
    try { visitorId = localStorage.getItem(VISITOR_KEY) || ''; } catch (err) { visitorId = ''; }
    return qaOn || visitorId.indexOf(api.TEST_VISITOR_PREFIX) === 0;
  }

  function assignmentsFor(experiments) {
    const assignments = Object.create(null);
    const list = experiments || [];
    for (let i = 0; i < list.length; i++) {
      const experiment = list[i];
      if (!experiment || experiment.id == null) continue;
      let stored = null;
      try { stored = localStorage.getItem(ASSIGNMENT_PREFIX + experiment.id); } catch (err) { stored = null; }
      if (stored) assignments[experiment.id] = stored;
    }
    return assignments;
  }

  // Ready experiments are sent now. An element rule that is not on the page
  // yet waits, then sends once, without applying the variant again.
  function reportExperienceImpressions(experiments, href) {
    if (ga4Reporting) return;
    ga4Reporting = true;
    const waiting = [];
    try {
      const list = experiments || ga4Experiments || [];
      const ready = [];
      for (let i = 0; i < list.length; i++) {
        const experiment = list[i];
        const activation = api.activationOf(experiment);
        const query = api.activationDelays(experiment)
          ? api.activationQuery(document, experiment)
          : api.elementQuery(document, api.elementSelectorOf(experiment));
        if (query.state === 'invalid') continue;
        if (query.state === 'missing') waiting.push(experiment);
        else ready.push(experiment);
      }
      const pageHref = href || (window.location && window.location.href) || '';
      const planned = planExperienceImpressions({
        experiments: ready,
        assignments: assignmentsFor(ready),
        pageKey: pageViewKey(pageHref),
        sent: ga4Sent,
        ga4: ga4Config,
        consentAllows: analyticsConsentAllows(window),
        transport: ga4Transport(window),
        preview: false,
        testTraffic: visitorLooksLikeTest(),
      });
      sendPlannedImpressions(window, planned, ga4Sent, ga4Gate);
    } finally {
      ga4Reporting = false;
    }
    const pageKey = pageViewKey(href || (window.location && window.location.href) || '');
    waiting.forEach(function (experiment) {
      const pending = api.activationDelays(experiment)
        ? api.exposeWhenReady(experiment, { document: document })
        : api.waitForElement(document, api.elementSelectorOf(experiment)).then(function (gate) {
          return { exposed: !!(gate && gate.found) };
        });
      pending.then(function (gate) {
        if (!gate || gate.exposed === false) return;
        if (pageViewKey(window.location && window.location.href) !== pageKey) return;
        reportExperienceImpressions([experiment], href);
      }).catch(function () { /* the impression is skipped if the wait fails */ });
    });
  }

  function reportGa4FromConsent() {
    reportExperienceImpressions(ga4Experiments, window.location.href);
  }

  async function init() {
    const mode = pageMode();

    // Before any await. A single-page app often rewrites the address as soon
    // as its own script runs, and that can drop ab_edit and token. Wrapping
    // history here, while this script is still synchronous, puts them back.
    if (mode.type === 'edit' && mode.variantId && mode.token) {
      bindEditHistory(window, mode.variantId, mode.token);
    }

    // Edit mode: ?ab_edit=<variant_id>&token=<token> hands off entirely to a
    // separate editor script, loaded only now (not for every real visitor) —
    // keeps this production snippet lean. No tracking/preview logic runs below
    // this point for an edit-mode page load, so an editing session never sends
    // a stray view event into real results. A later ab_preview in the same URL
    // is preview mode instead — the newest link wins.
    if (mode.type === 'edit' && mode.variantId) {
      let blocked = null;
      if (mode.token) {
        try {
          const res = await fetch(
            `${API_BASE}/api/editor/variants/${encodeURIComponent(mode.variantId)}?token=${encodeURIComponent(mode.token)}`,
            { cache: 'no-store' }
          );
          const data = await res.json().catch(() => ({}));
          if (data && data.code === 'archived') blocked = data;
        } catch (err) {
          blocked = null;
        }
      }
      const previous = document.querySelectorAll('script[data-pivit-editor]');
      for (let i = 0; i < previous.length; i++) previous[i].remove();
      if (blocked) {
        showExpiredNotice(blocked);
        revealPage();
        return;
      }
      const editorScript = document.createElement('script');
      editorScript.src = `${API_BASE}/snippet/editor.js?v=${EDITOR_VERSION}`;
      editorScript.async = false;
      editorScript.setAttribute('data-pivit-editor', '1');
      editorScript.setAttribute('data-api', API_BASE);
      editorScript.setAttribute('data-variant-id', mode.variantId);
      if (mode.token) editorScript.setAttribute('data-token', mode.token);
      document.head.appendChild(editorScript);
      revealPage();
      return;
    }

    // Preview needs both the variant id and a signed token. The token is what
    // lets a draft or paused experiment through; the id alone does not.
    const wantsPreview = mode.type === 'preview' && !!(mode.variantId && mode.token);

    // Device frames are a preview of the saved variant. The top document does
    // not apply changes: the frame loads this URL without pivit_device, and
    // that load runs CSS, HTML and JavaScript exactly as a visitor would,
    // including page_css, page_js and banner.
    const devicePreview = wantsPreview
      ? previewDevice(lastQuery(new URLSearchParams(window.location.search), 'pivit_device'))
      : '';
    if (devicePreview) {
      mountDevicePreview(devicePreview);
      revealPage();
      return;
    }

    if (!wantsPreview && !hasTrackingConsent()) {
      // No consent yet (and this isn't a preview) — don't write to localStorage,
      // don't fetch experiments, don't apply changes, don't send anything. The
      // visitor just sees the page exactly as if this snippet weren't there.
      revealPage();
      return;
    }

    if (!wantsPreview) {
      qaOn = api.applyQaFlag(localStorage, document.cookie, window.location.search, function (value) {
        document.cookie = value;
      });
    }

    // A v_pt visitor is test traffic even before ?pivit_qa=1 is on the URL.
    // The experiments request has to say so, or a demo test is left out of
    // the list and that visitor is never bucketed.
    let storedVisitor = '';
    try { storedVisitor = localStorage.getItem(VISITOR_KEY) || ''; } catch (e) { storedVisitor = ''; }
    const fetchAsTest = !wantsPreview && (qaOn || storedVisitor.indexOf(api.TEST_VISITOR_PREFIX) === 0);

    const url = encodeURIComponent(window.location.href);
    const previewQuery = wantsPreview
      ? `&preview=1&preview_variant=${encodeURIComponent(mode.variantId)}&preview_token=${encodeURIComponent(mode.token)}`
      : '';

    try {
      const res = await fetch(
        api.withQaQuery(api.withSite(`${API_BASE}/api/experiments?url=${url}${previewQuery}`, SITE_KEY), fetchAsTest),
        { cache: 'no-store' }
      );
      if (!res || res.ok === false || (typeof res.status === 'number' && res.status >= 400)) {
        throw new Error('config');
      }
      const data = await res.json();

      // Authorised preview: show only that experiment's variant. Do not assign
      // a visitor, do not write localStorage, and do not log any event. A
      // preview URL whose token was rejected shows the page unchanged — never
      // another experiment that happens to match the same host.
      if (wantsPreview) {
        if (data && data.preview_expired && data.preview_expired.code === 'archived') {
          showExpiredNotice(data.preview_expired);
          revealPage();
          return;
        }
        const match = data.preview && data.preview.variant_id === mode.variantId
          ? previewVariant(data.experiments, data.preview)
          : null;
        if (!match && data && data.preview_refused) {
          if (typeof console !== 'undefined' && console.warn) {
            console.warn(api.previewRefusalLine(data.preview_refused));
          }
          showPreviewRefusal(data.preview_refused);
          revealPage();
          return;
        }
        if (match) {
          api.mountStepsNote(document, match.variant && match.variant.steps_note);
          const previewActivation = api.activationOf(match.experiment);
          const selector = previewActivation.type === 'element' ? '' : api.elementSelectorOf(match.experiment);
          const query = api.elementQuery(document, selector);
          if (query.state === 'present' || query.state === 'none') {
            applyVariantChanges(match.variant, { preview: true });
            console.info(api.previewInfo(match.experiment, match.variant, { found: true, reason: query.state }));
          } else if (query.state === 'invalid') {
            console.info(api.previewInfo(match.experiment, match.variant, { found: false, reason: 'invalid' }));
          } else {
            // Reveal now. A page without the element must not stay blank
            // for the whole wait. Apply later only if the element appears.
            revealPage();
            console.info('[ab] preview mode — waiting for "' + selector + '" before showing experiment "' + match.experiment.name + '". No events are being logged.');
            const gate = await api.waitForElement(document, selector);
            if (gate.found) applyVariantChanges(match.variant, { preview: true });
            console.info(api.previewInfo(match.experiment, match.variant, gate));
            return;
          }
        }
        revealPage();
        return;
      }

      if (!hasTrackingConsent()) {
        revealPage();
        return;
      }

      rememberPublicGa4(data);
      try { signalsReporter.remember(data); }
      catch (err) { /* Signals stays off when the field cannot be read */ }
      if (customTrackingAllowed(mode)) customTracking = true;

      const visitorId = getVisitorId();
      const enrolledThisView = Object.create(null);
      // One record for this document. A test applied on the first load, or
      // on a later address, is not applied again until the next full load.
      const appliedOnPage = Object.create(null);
      const activationSession = createActivationSession();
      const navigationGate = createNavigationGate();

      function watchWaiting(waiting, href, enrolled, stayOnPage) {
        const pageKey = pageViewKey(href || window.location.href);
        const keep = Object.create(null);
        (waiting || []).forEach((experiment) => {
          if (experiment && api.activationDelays(experiment) && experiment.id != null) {
            keep[experiment.id] = 1;
          }
        });
        activationSession.retain(keep);
        (waiting || []).forEach((experiment) => {
          if (api.activationDelays(experiment)) {
            activationSession.arm(experiment, {
              document: document,
              href: href || window.location.href,
              currentHref: function () { return window.location.href; },
              onExpose: function () {
                if (!hasTrackingConsent()) return;
                applyMatchingExperiments({
                  experiments: [experiment],
                  href: window.location.href,
                  document: document,
                  visitorId: visitorId,
                  qaOn: qaOn,
                  applied: appliedOnPage,
                  enrolledThisView: enrolled,
                });
              },
            });
            return;
          }
          api.exposeWhenReady(experiment, {
            document: document,
            onExpose: function () {
              if (!hasTrackingConsent()) return;
              if (stayOnPage && pageViewKey(window.location.href) !== pageKey) return;
              applyMatchingExperiments({
                experiments: [experiment],
                href: window.location.href,
                document: document,
                visitorId: visitorId,
                qaOn: qaOn,
                applied: appliedOnPage,
                enrolledThisView: enrolled,
              });
            },
          }).catch((err) => {
            console.warn('[ab] element wait failed:', err);
          });
        });
      }

      const first = applyMatchingExperiments({
        experiments: data.experiments || [],
        href: window.location.href,
        document: document,
        visitorId: visitorId,
        qaOn: qaOn,
        applied: appliedOnPage,
        enrolledThisView: enrolledThisView,
      });
      watchWaiting(first.waiting, window.location.href, enrolledThisView, false);
      if (data && data.datalayer_events === true) watchDataLayer(window, noteDataLayerEvent);

      watchAnalyticsConsent(window, reportGa4FromConsent);

      function refreshAfterNavigation(href) {
        const nextMode = modeFromHref(href);
        // An edit or preview address is a full-load handoff. A client-side
        // change into one of those must not enrol or send a view.
        if (nextMode.type === 'edit' || nextMode.type === 'preview') return;
        rewatchPendingChanges();
        // Queued, so the page view does not sit in front of the re-check.
        scheduleSignalsPageview(href);
        const token = navigationGate.start();
        fetch(publicExperimentsUrl(href, fetchAsTest), { cache: 'no-store' })
          .then(function (res) {
            if (!res || res.ok === false || (typeof res.status === 'number' && res.status >= 400)) return null;
            return res.json();
          })
          .then(function (next) {
            if (!next) return;
            if (!navigationGate.current(token, href, window.location.href)) return;
            if (!hasTrackingConsent()) return;
            rememberPublicGa4(next);
            try { signalsReporter.remember(next); }
            catch (err) { /* keep the previous Signals decision */ }
            watchAnalyticsConsent(window, reportGa4FromConsent);
            if (next && next.datalayer_events === true) watchDataLayer(window, noteDataLayerEvent);
            const delivered = deliverNavigation({
              experiments: (next && next.experiments) || [],
              href: href,
              document: document,
              visitorId: visitorId,
              qaOn: qaOn,
              applied: appliedOnPage,
              reportOne: function (experiment, pageHref) {
                reportExperienceImpressions([experiment], pageHref);
              },
              reportAll: function (experiments, pageHref) {
                reportExperienceImpressions(experiments, pageHref);
              },
            });
            watchWaiting(delivered.waiting, href, delivered.enrolledThisView, true);
            checkUrlGoals(visitorId, delivered.enrolledThisView, href);
          })
          .catch(function () { /* a later address change can still report */ });
      }

      if (spaRecheckAllowed(mode, scriptTag)) {
        startSpaRecheck(window, {
          mode: mode,
          script: scriptTag,
          applied: appliedOnPage,
          initialHref: window.location.href,
          onNavigate: refreshAfterNavigation,
        });
      } else {
        // data-spa="off": tests and URL goals stay on the full load. GA4
        // still follows the address, once per address, as before. Signals
        // follows it too. The same tenth-of-a-second collapse applies, so
        // a burst of writes sends one page view for the address landed on.
        const signalsRoute = createRouteSession({
          initialKey: pageViewKey(window.location.href),
          currentHref: function () { return window.location.href; },
          onChange: function (href) { scheduleSignalsPageview(href); },
        });
        bindSpaRouteChanges(window, function () {
          rewatchPendingChanges();
          const href = window.location.href;
          const token = navigationGate.start();
          fetch(publicExperimentsUrl(href, fetchAsTest), { cache: 'no-store' })
            .then(function (res) {
              if (!res || res.ok === false || (typeof res.status === 'number' && res.status >= 400)) return null;
              return res.json();
            })
            .then(function (next) {
              if (!next) return;
              if (!navigationGate.current(token, href, window.location.href)) return;
              if (!hasTrackingConsent()) return;
              rememberPublicGa4(next);
              try { signalsReporter.remember(next); }
              catch (err) { /* keep the previous Signals decision */ }
              watchAnalyticsConsent(window, reportGa4FromConsent);
              if (next && next.datalayer_events === true) watchDataLayer(window, noteDataLayerEvent);
              reportExperienceImpressions((next && next.experiments) || [], href);
            })
            .catch(function () { /* a later address change can still report */ });
          signalsRoute.schedule();
        });
      }

      // Reveal now. Experiments whose element is already there are applied.
      // A missing element does not hold the page blank: a site-wide URL rule
      // would otherwise hide every page that will never have the button.
      // The observer still applies the variant if the element appears in time.
      // A change whose own element renders late is applied when it appears,
      // for up to ten seconds. That wait does not keep the anti-flicker
      // class on: the change is written before the next paint once the
      // element is in the document.
      revealPage();
      // After the reveal, on a timer, so a page view cannot delay the
      // variant or the anti-flicker class coming off.
      scheduleSignalsPageview(window.location.href);

      // Check "visited a URL" goals on every page load — including pages with no
      // on-page experiment at all, e.g. a /thank-you confirmation page. A
      // single-page app checks again from refreshAfterNavigation.
      await checkUrlGoals(visitorId, enrolledThisView);
    } catch (err) {
      revealPage(); // never leave the page hidden just because the API call failed
    }
  }

  async function startSnippet() {
    const hideTimer = armAntiFlickerRelease();
    try {
      await init();
    } catch (err) {
      // A throw in the snippet must not break the page or print a stack.
    } finally {
      revealPage();
      clearAntiFlickerRelease(hideTimer);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startSnippet);
  } else {
    startSnippet();
  }

  // One click beacon per visitor + experiment + goal. localStorage is the
  // record; if it throws, clickSeen still blocks a repeat on this page.
  function clickStorageKey(visitorId, experimentId, goalId) {
    return '_ab_click_' + visitorId + '_' + experimentId + '_' + goalId;
  }
  function elementStorageKey(visitorId, experimentId, goalId) {
    return '_ab_element_' + visitorId + '_' + experimentId + '_' + goalId;
  }
  function claimOnce(storage, key, memory) {
    if (!memory || !key) return false;
    if (memory[key]) return false;
    try {
      if (storage && storage.getItem && storage.getItem(key)) {
        memory[key] = 1;
        return false;
      }
    } catch (e) { /* private mode or a blocked store — fall through to memory */ }
    memory[key] = 1;
    try {
      if (storage && storage.setItem) storage.setItem(key, '1');
    } catch (e) { /* the memory flag above is the fallback */ }
    return true;
  }
  function claimClick(storage, visitorId, experimentId, goalId, memory) {
    return claimOnce(storage, clickStorageKey(visitorId, experimentId, goalId), memory || clickSeen);
  }
  function claimElement(storage, visitorId, experimentId, goalId, memory) {
    return claimOnce(storage, elementStorageKey(visitorId, experimentId, goalId), memory || elementSeen);
  }
  function customStorageKey(visitorId, experimentId, goalId) {
    return '_ab_custom_' + visitorId + '_' + experimentId + '_' + goalId;
  }
  function claimCustom(storage, visitorId, experimentId, goalId, memory) {
    return claimOnce(storage, customStorageKey(visitorId, experimentId, goalId), memory || customSeen);
  }

  // Keep this pattern in step with src/goals.js. experience_impression is
  // the Send to GA4 event and is never a custom goal. The limits live in
  // the function so a test that returns before this line still has them.
  function normaliseCustomEventName(value) {
    const max = 64;
    const pattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
    if (typeof value !== 'string') return '';
    const name = value.trim();
    if (!name || name.length > max) return '';
    if (name === 'experience_impression') return '';
    if (!pattern.test(name)) return '';
    return name;
  }
  function isQueueList(item) {
    if (Array.isArray(item)) return true;
    if (!item || typeof item !== 'object') return false;
    if (typeof item.length !== 'number') return false;
    return Object.prototype.toString.call(item) === '[object Arguments]';
  }
  function eventNameFromQueueItem(item) {
    if (typeof item === 'string') return normaliseCustomEventName(item);
    if (!item || typeof item !== 'object') return '';
    if (isQueueList(item)) {
      if (item[0] === 'activate') return '';
      if (item[0] === 'track') return typeof item[1] === 'string' ? normaliseCustomEventName(item[1]) : '';
      if (typeof item[0] === 'string') return normaliseCustomEventName(item[0]);
      return '';
    }
    if (typeof item.event === 'string') return normaliseCustomEventName(item.event);
    return '';
  }
  // A plain object of properties. Arrays and argument lists are not props.
  function plainCustomProps(value) {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) return null;
    if (Object.prototype.toString.call(value) === '[object Arguments]') return null;
    return value;
  }
  function activationKeyFromQueueItem(item) {
    if (!isQueueList(item) || item[0] !== 'activate') return '';
    return typeof item[1] === 'string' ? item[1].trim() : '';
  }
  function propsFromQueueItem(item) {
    if (!item || typeof item !== 'object') return null;
    if (isQueueList(item)) {
      if (item[0] === 'track') return plainCustomProps(item[2]);
      return plainCustomProps(item[1]);
    }
    return plainCustomProps(item);
  }
  // Keep in step with src/goals.js. null means the conditions are not usable,
  // so the goal must not convert. An empty list means the event name is enough.
  function customWhenFromGoal(when) {
    if (when == null) return [];
    if (!Array.isArray(when)) return null;
    const keyPattern = /^[A-Za-z0-9_.-]{1,64}$/;
    const out = [];
    for (let i = 0; i < when.length; i++) {
      const item = when[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const key = typeof item.key === 'string' ? item.key.trim() : '';
      let value = '';
      if (typeof item.value === 'string') value = item.value.trim();
      else if (typeof item.value === 'number' && isFinite(item.value)) value = String(item.value);
      else if (typeof item.value === 'boolean') value = item.value ? 'true' : 'false';
      else return null;
      if (!key && !value) continue;
      if (!key || !value) return null;
      if (key.length > 64 || !keyPattern.test(key)) return null;
      if (value.length > 100) return null;
      out.push({ key: key, value: value });
    }
    return out;
  }
  function customValueEquals(actual, expected) {
    if (typeof actual === 'string' || typeof actual === 'boolean') {
      return String(actual).trim() === String(expected).trim();
    }
    if (typeof actual === 'number' && isFinite(actual)) {
      return String(actual).trim() === String(expected).trim();
    }
    return false;
  }
  // A dataLayer push counts only when the test's tick is on. pivit.track
  // has no source, so it still counts when the dataLayer tick is off.
  // A goal saved before the tick existed has no datalayer field and counts.
  function customEventMatches(goal, entry) {
    if (!goal || !entry) return false;
    if (entry.name !== goal.event) return false;
    if (entry.source === 'dataLayer' && goal.datalayer === false) return false;
    return customPropertiesMatch(goal.when, entry.props);
  }
  function customPropertiesMatch(when, props) {
    const conditions = customWhenFromGoal(when);
    if (conditions === null) return false;
    if (!conditions.length) return true;
    const source = plainCustomProps(props);
    if (!source) return false;
    for (let i = 0; i < conditions.length; i++) {
      const condition = conditions[i];
      if (!Object.prototype.hasOwnProperty.call(source, condition.key)) return false;
      if (!customValueEquals(source[condition.key], condition.value)) return false;
    }
    return true;
  }
  function dataLayerEntryEventName(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return '';
    if (Object.prototype.toString.call(entry) === '[object Arguments]') return '';
    if (typeof entry.event !== 'string') return '';
    return normaliseCustomEventName(entry.event);
  }
  function customGoalsFrom(goals, context) {
    const ctx = context || {};
    const list = goals || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const goal = list[i] || {};
      if (goal.type !== 'custom') continue;
      const eventName = normaliseCustomEventName(goal.event);
      if (!eventName) continue;
      const when = customWhenFromGoal(goal.when);
      if (when === null) continue;
      out.push({
        experimentId: ctx.experimentId,
        variantId: ctx.variantId,
        visitorId: ctx.visitorId,
        goalId: goal.id || eventName,
        event: eventName,
        when: when,
        datalayer: ctx.datalayer !== false,
      });
    }
    return out;
  }
  function customGoalsFromExperiments(experiments, assignments, visitorId) {
    const assigned = assignments || {};
    const out = [];
    (experiments || []).forEach(function (experiment) {
      if (!experiment) return;
      const variantId = assigned[experiment.id];
      const variant = (experiment.variants || []).find(function (item) { return item.id === variantId; });
      if (!variant) return;
      const list = customGoalsFrom(goalsFor(experiment, variant), {
        experimentId: experiment.id,
        variantId: variantId,
        visitorId: visitorId,
        datalayer: !experiment || experiment.datalayer_events !== false,
      });
      for (let i = 0; i < list.length; i++) out.push(list[i]);
    });
    return out;
  }
  function customTrackingAllowed(mode) {
    if (mode && (mode.type === 'edit' || mode.type === 'preview')) return false;
    return true;
  }
  function installPivitTracker(win, onTrack) {
    if (!win) return null;
    const previous = win.pivit;
    if (previous && previous.__pivitTracker === true) return previous;
    if (typeof previous === 'function') return previous;
    const queued = Array.isArray(previous) ? previous.slice() : [];
    function track(name, props) {
      if (typeof onTrack === 'function') onTrack(name, props);
    }
    function activate(key) {
      try { rememberManualActivation(key); }
      catch (err) { /* a queued call must not break the page */ }
    }
    function replay() {
      for (let i = 0; i < queued.length; i++) {
        const key = activationKeyFromQueueItem(queued[i]);
        if (key) {
          activate(key);
          continue;
        }
        const name = eventNameFromQueueItem(queued[i]);
        if (name) track(name, propsFromQueueItem(queued[i]));
      }
    }
    function addActivate(target) {
      const prior = target.activate;
      if (typeof prior === 'function') {
        target.activate = function (key) {
          const result = prior.apply(target, arguments);
          activate(key);
          return result;
        };
      } else {
        target.activate = function (key) { activate(key); };
      }
    }
    if (previous && typeof previous === 'object' && !Array.isArray(previous)) {
      const priorTrack = previous.track;
      if (typeof priorTrack === 'function') {
        previous.track = function (name, props) {
          const result = priorTrack.apply(previous, arguments);
          track(name, props);
          return result;
        };
      } else {
        previous.track = function (name, props) { track(name, props); };
      }
      addActivate(previous);
      previous.__pivitTracker = true;
      replay();
      return previous;
    }
    const tracker = { track: track, activate: activate, __pivitTracker: true };
    try {
      win.pivit = tracker;
    } catch (err) {
      return null;
    }
    replay();
    return tracker;
  }
  function hookDataLayer(win, onEvent) {
    if (!win || !Array.isArray(win.dataLayer)) return { hooked: false, scanned: 0 };
    return hookDataLayerValue(win.dataLayer, onEvent);
  }
  function hookDataLayerValue(layer, onEvent) {
    if (!Array.isArray(layer)) return { hooked: false, scanned: 0 };
    if (layer.__pivitCustomEvents === true) return { hooked: true, scanned: 0 };
    let scanned = 0;
    for (let i = 0; i < layer.length; i++) {
      const name = dataLayerEntryEventName(layer[i]);
      if (!name) continue;
      scanned += 1;
      try { if (typeof onEvent === 'function') onEvent(name, layer[i]); } catch (err) { /* the entry stays on dataLayer */ }
    }
    const original = typeof layer.push === 'function' ? layer.push : Array.prototype.push;
    function wrapped() {
      const result = original.apply(layer, arguments);
      try {
        for (let i = 0; i < arguments.length; i++) {
          const name = dataLayerEntryEventName(arguments[i]);
          if (name && typeof onEvent === 'function') onEvent(name, arguments[i]);
        }
      } catch (err) { /* the push already landed */ }
      return result;
    }
    wrapped.__pivitCustomEvents = true;
    if (original && original.__pivitGa4Watch) wrapped.__pivitGa4Watch = true;
    try {
      layer.push = wrapped;
      layer.__pivitCustomEvents = true;
    } catch (err) {
      return { hooked: false, scanned: scanned };
    }
    return { hooked: true, scanned: scanned };
  }
  function noteDataLayerEvent(name, props) {
    noteCustomEvent(name, props, 'dataLayer');
  }
  function watchDataLayer(win, onEvent) {
    if (!win) return { hooked: false, scanned: 0 };
    if (win.__pivitDataLayerWatch === true) return hookDataLayer(win, onEvent);
    let current = win.dataLayer;
    let scanned = 0;
    function attach(value) {
      current = value;
      const result = hookDataLayerValue(value, onEvent);
      scanned += result.scanned || 0;
      return result;
    }
    if (Array.isArray(current)) attach(current);
    let defined = false;
    try {
      Object.defineProperty(win, 'dataLayer', {
        configurable: true,
        enumerable: true,
        get: function () { return current; },
        set: function (value) { attach(value); },
      });
      defined = true;
    } catch (err) {
      defined = false;
    }
    try { win.__pivitDataLayerWatch = true; } catch (err) { /* a sealed window still has the push hook */ }
    const hooked = defined || (Array.isArray(current) && current.__pivitCustomEvents === true);
    return { hooked: hooked, scanned: scanned };
  }

  // Goals saved before types existed have no "type" and are always click.
  // URL goals are handled by checkUrlGoals, not by this listener.
  function clickGoalsFrom(goals, context) {
    const ctx = context || {};
    const list = goals || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const goal = list[i] || {};
      const type = goal.type || 'click';
      if (type !== 'click' || typeof goal.selector !== 'string' || !goal.selector) continue;
      out.push({
        experimentId: ctx.experimentId,
        variantId: ctx.variantId,
        visitorId: ctx.visitorId,
        goalId: goal.id || goal.selector,
        selector: goal.selector,
      });
    }
    return out;
  }

  // type must be element. A goal saved before types existed is a click, and
  // a click goal is left to the document listener.
  function elementGoalsFrom(goals, context) {
    const ctx = context || {};
    const list = goals || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const goal = list[i] || {};
      if (goal.type !== 'element' || typeof goal.selector !== 'string') continue;
      const selector = goal.selector.trim();
      if (!selector) continue;
      out.push({
        experimentId: ctx.experimentId,
        variantId: ctx.variantId,
        visitorId: ctx.visitorId,
        goalId: goal.id || selector,
        selector: selector,
      });
    }
    return out;
  }

  // The innermost element that matches. composedPath sees through a shadow
  // root, where event.target is retargeted to the host. An invalid selector
  // matches nothing and does not throw into the page.
  function nodesForClick(event) {
    if (!event) return [];
    if (typeof event.composedPath === 'function') {
      try {
        const path = event.composedPath();
        if (path && path.length) return path;
      } catch (err) { /* fall through to the target chain */ }
    }
    const nodes = [];
    let current = null;
    if (event.target !== undefined && event.nodeType == null) current = event.target;
    else current = event;
    if (current && current.nodeType === 3) current = current.parentElement || null;
    while (current) {
      nodes.push(current);
      if (current.nodeType === 9) break;
      current = current.parentElement || null;
    }
    return nodes;
  }
  function clickGoalElement(event, selector) {
    if (typeof selector !== 'string' || !selector) return null;
    const nodes = nodesForClick(event);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || node.nodeType !== 1 || typeof node.matches !== 'function') continue;
      try {
        if (node.matches(selector)) return node;
      } catch (err) {
        return null;
      }
    }
    return null;
  }

  // One capture listener. track() can be called again as further experiments
  // enrol; it does not add a second listener. The click is never cancelled.
  function createClickTracker(doc, hooks) {
    const goals = [];
    let listening = false;
    const claim = hooks && hooks.claim;
    const send = hooks && hooks.send;
    function onClick(event) {
      for (let i = 0; i < goals.length; i++) {
        const goal = goals[i];
        if (!clickGoalElement(event, goal.selector)) continue;
        if (!claim(goal, event)) continue;
        send(goal, event);
      }
    }
    return {
      track: function (list) {
        const adding = list || [];
        for (let i = 0; i < adding.length; i++) {
          const goal = adding[i];
          if (!goal || typeof goal.selector !== 'string' || !goal.selector) continue;
          goals.push(goal);
        }
        if (listening) return;
        if (!doc || typeof doc.addEventListener !== 'function') return;
        if (!goals.length) return;
        listening = true;
        doc.addEventListener('click', onClick, true);
      },
    };
  }

  // One observer for every element goal on this document. An initial
  // querySelector covers an element that is already there. Later renders,
  // including a step swap that does not change the address, notify the
  // observer. Each goal is removed when it is found or its selector cannot
  // be queried. The observer disconnects when none are left. A later test
  // that enrols on this document starts a fresh observer.
  function createElementWatcher(doc, hooks) {
    const goals = [];
    const claim = hooks && hooks.claim;
    const send = hooks && hooks.send;
    const Observer = (hooks && hooks.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    let observer = null;
    let looking = false;

    function disconnect() {
      if (!observer) return;
      try { observer.disconnect(); } catch (err) { /* already gone */ }
      observer = null;
    }

    function drop(goal) {
      const index = goals.indexOf(goal);
      if (index !== -1) goals.splice(index, 1);
      if (!goals.length) disconnect();
    }

    function sameGoal(left, right) {
      return left.visitorId === right.visitorId
        && left.experimentId === right.experimentId
        && left.goalId === right.goalId
        && left.selector === right.selector;
    }

    function look() {
      if (looking) return;
      looking = true;
      try {
        const pending = goals.slice();
        for (let i = 0; i < pending.length; i++) {
          const goal = pending[i];
          if (goals.indexOf(goal) === -1) continue;
          const query = elementQuery(doc, goal.selector);
          if (query.state === 'invalid') {
            drop(goal);
            continue;
          }
          if (query.state !== 'present') continue;
          drop(goal);
          let claimed = false;
          try { claimed = typeof claim === 'function' && claim(goal); }
          catch (err) { claimed = false; }
          if (!claimed || typeof send !== 'function') continue;
          try { send(goal); }
          catch (err) { /* the claim is already stored, so this is not retried */ }
        }
      } finally {
        looking = false;
      }
    }

    function ensureObserver() {
      if (observer || !goals.length || !Observer || !doc) return;
      try {
        observer = new Observer(function () { look(); });
        const target = doc.documentElement || doc.body || doc;
        if (!target || typeof observer.observe !== 'function') {
          observer = null;
          return;
        }
        observer.observe(target, { childList: true, subtree: true });
      } catch (err) {
        observer = null;
      }
    }

    return {
      watch: function (list) {
        const adding = list || [];
        for (let i = 0; i < adding.length; i++) {
          const goal = adding[i];
          if (!goal || typeof goal.selector !== 'string' || !goal.selector) continue;
          let seen = false;
          for (let j = 0; j < goals.length; j++) {
            if (sameGoal(goals[j], goal)) { seen = true; break; }
          }
          if (!seen) goals.push(goal);
        }
        look();
        if (!goals.length) return;
        ensureObserver();
        look();
      },
      disconnect: disconnect,
    };
  }

  // Keep in step with public/url-match.js. scripts/goals.test.js checks they agree.
  function stripEdge(value) {
    let s = String(value || '').trim();
    let strippedQuery = false;
    if (s.endsWith('?')) { s = s.slice(0, -1); strippedQuery = true; }
    if (s.length > 1 && s.endsWith('/') && !s.endsWith('://')) s = s.slice(0, -1);
    return { value: s, strippedQuery: strippedQuery };
  }
  function urlCandidates(href) {
    const raw = String(href || '').trim();
    const out = [];
    function add(value) { if (value && out.indexOf(value) === -1) out.push(value); }
    add(raw);
    try {
      const u = new URL(raw, 'https://placeholder.invalid');
      if (/^https?:\/\//i.test(raw) || raw.charAt(0) === '/') {
        add(u.pathname + u.search + u.hash);
        add(u.origin + u.pathname + u.search + u.hash);
        if (!u.search) { add(u.pathname); add(u.origin + u.pathname); }
      }
    } catch (e) {}
    return out;
  }
  function pathOnly(value) {
    const q = value.indexOf('?');
    const h = value.indexOf('#');
    let end = value.length;
    if (q !== -1) end = Math.min(end, q);
    if (h !== -1 && (q === -1 || h < q)) end = h;
    return value.slice(0, end);
  }
  function sameEdge(left, right) {
    if (right.value === left.value) return true;
    if (!left.strippedQuery) return false;
    return stripEdge(pathOnly(right.value)).value === left.value;
  }
  function startsEdge(left, right) {
    if (!left.value) return false;
    if (right.value.indexOf(left.value) === 0) return true;
    if (!left.strippedQuery) return false;
    return stripEdge(pathOnly(right.value)).value.indexOf(left.value) === 0;
  }
  function readQuantifier(source, i) {
    const c = source.charAt(i);
    if (c !== '+' && c !== '*' && c !== '?' && c !== '{') return { quantified: false, repeating: false, next: i };
    if (c !== '{') {
      let next = i + 1;
      if (source.charAt(next) === '?' || source.charAt(next) === '+') next += 1;
      return { quantified: true, repeating: c === '+' || c === '*', next: next };
    }
    const m = /^\{(\d+)(,(\d*))?\}/.exec(source.slice(i));
    if (!m) return { quantified: false, repeating: false, next: i };
    let next = i + m[0].length;
    if (source.charAt(next) === '?' || source.charAt(next) === '+') next += 1;
    const min = Number(m[1]);
    const max = m[2] == null ? min : (m[3] === '' ? Infinity : Number(m[3]));
    return { quantified: true, repeating: max > 1, next: next };
  }
  function starHeight(source) {
    let i = 0;
    const n = source.length;
    const frames = [{ alt: 0, max: 0, last: 0, altUsed: false }];
    function frame() { return frames[frames.length - 1]; }
    while (i < n) {
      const c = source.charAt(i);
      if (c === '\\') {
        if (i + 1 >= n) return -1;
        frame().last = 0;
        i += 2;
        continue;
      }
      if (c === '[') {
        i += 1;
        if (source.charAt(i) === '^') i += 1;
        if (source.charAt(i) === ']') i += 1;
        let closed = false;
        while (i < n) {
          if (source.charAt(i) === '\\') { i += 2; continue; }
          if (source.charAt(i) === ']') { closed = true; i += 1; break; }
          i += 1;
        }
        if (!closed) return -1;
        frame().last = 0;
        continue;
      }
      if (c === '(') {
        frames.push({ alt: 0, max: 0, last: 0, altUsed: false });
        i += 1;
        if (source.charAt(i) === '?') {
          i += 1;
          if (source.charAt(i) === '<') i += 1;
          while (i < n && source.charAt(i) !== ':' && source.charAt(i) !== ')') i += 1;
          if (source.charAt(i) === ':') i += 1;
        }
        continue;
      }
      if (c === ')') {
        if (frames.length < 2) return -1;
        const done = frames.pop();
        const h = Math.max(done.max, done.alt, done.last);
        i += 1;
        const q = readQuantifier(source, i);
        const f = frame();
        const repeating = q.quantified && q.repeating;
        if (done.altUsed && repeating) return 99;
        f.last = repeating ? h + 1 : h;
        if (f.last > f.alt) f.alt = f.last;
        if (q.quantified) i = q.next;
        continue;
      }
      if (c === '|') {
        const f = frame();
        f.altUsed = true;
        if (f.alt > f.max) f.max = f.alt;
        if (f.last > f.max) f.max = f.last;
        f.alt = 0;
        f.last = 0;
        i += 1;
        continue;
      }
      if (c === '+' || c === '*' || c === '?' || c === '{') {
        const q = readQuantifier(source, i);
        if (!q.quantified) { frame().last = 0; i += 1; continue; }
        const f = frame();
        if (q.repeating) { f.last += 1; if (f.last > f.alt) f.alt = f.last; }
        i = q.next;
        continue;
      }
      frame().last = 0;
      i += 1;
    }
    if (frames.length !== 1) return -1;
    const top = frames[0];
    return Math.max(top.max, top.alt, top.last);
  }
  function isSafeRegex(pattern) {
    if (typeof pattern !== 'string') return false;
    if (pattern.length < 1 || pattern.length > 200) return false;
    if (/\\[1-9]/.test(pattern)) return false;
    try { new RegExp(pattern); } catch (e) { return false; }
    const height = starHeight(pattern);
    return height >= 0 && height <= 1;
  }
  function qaFlagFromSearch(search) {
    const query = String(search || '').replace(/^\?/, '');
    if (!query) return null;
    const values = new URLSearchParams(query).getAll('pivit_qa');
    if (!values.length) return null;
    const last = values[values.length - 1];
    if (last === '1') return '1';
    if (last === '0') return '0';
    return null;
  }

  function cookieHasQa(cookie) {
    const parts = String(cookie || '').split(';');
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].trim() === 'pivit_qa=1') return true;
    }
    return false;
  }

  function readQaFlag(storage, cookie) {
    try {
      if (storage && storage.getItem('pivit_qa') === '1') return true;
    } catch (e) { /* storage blocked */ }
    return cookieHasQa(cookie);
  }

  function applyQaFlag(storage, cookie, search, writeCookie) {
    const flag = qaFlagFromSearch(search);
    if (flag === '1') {
      try { if (storage) storage.setItem('pivit_qa', '1'); } catch (e) { /* storage blocked */ }
      if (typeof writeCookie === 'function') writeCookie('pivit_qa=1; Path=/; Max-Age=31536000; SameSite=Lax');
      return true;
    }
    if (flag === '0') {
      try { if (storage) storage.removeItem('pivit_qa'); } catch (e) { /* storage blocked */ }
      if (typeof writeCookie === 'function') writeCookie('pivit_qa=; Path=/; Max-Age=0; SameSite=Lax');
      return false;
    }
    return readQaFlag(storage, cookie);
  }

  function eventBody(fields, flagged) {
    const body = {
      experiment_id: fields.experiment_id,
      variant_id: fields.variant_id,
      visitor_id: fields.visitor_id,
      event_type: fields.event_type,
      goal_id: fields.goal_id || null,
    };
    if (fields.event_type === 'view' && (fields.change_applied === true || fields.change_applied === false)) {
      body.change_applied = fields.change_applied;
    }
    const id = fields.visitor_id;
    if (flagged || (typeof id === 'string' && id.indexOf('v_pt') === 0)) body.is_test = true;
    if (fields.site && /^site_[a-f0-9]{16,80}$/i.test(fields.site)) body.site = fields.site;
    const revision = Number(fields.content_revision);
    if (
      (fields.event_type === 'view' || fields.event_type === 'convert')
      && Number.isInteger(revision)
      && revision >= 1
      && revision <= 1000000
    ) {
      body.content_revision = revision;
    }
    return body;
  }

  function validSiteKey(value) {
    const key = typeof value === 'string' ? value.trim() : '';
    return /^site_[a-f0-9]{16,80}$/i.test(key) ? key : '';
  }

  function scriptSrcUrl(scriptTag) {
    const src = scriptTag && scriptTag.src;
    if (!src) return null;
    try {
      const base = (typeof document !== 'undefined' && document.baseURI) || 'https://pivitlab.invalid';
      return new URL(src, base);
    } catch (e) {
      return null;
    }
  }

  // An api query value has to be an http(s) origin. Anything else is ignored
  // and the script's own origin is used instead.
  function apiOrigin(value) {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    if (!text) return '';
    let url;
    try { url = new URL(text); } catch (e) { return ''; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    if (url.search || url.hash) return '';
    if (url.pathname !== '/' && url.pathname !== '') return '';
    return url.origin;
  }

  // data-site wins when it is a real key. A missing or invalid data-site
  // falls through to ?site= on the script address. data-api wins over ?api=.
  // No key at all is the legacy tag: siteKey stays empty.
  function tagInstall(scriptTag) {
    const url = scriptSrcUrl(scriptTag);
    const attrSite = scriptTag && typeof scriptTag.getAttribute === 'function'
      ? validSiteKey(scriptTag.getAttribute('data-site'))
      : '';
    const querySite = url ? validSiteKey(url.searchParams.get('site')) : '';
    const siteKey = attrSite || querySite;
    let apiBase = '';
    const attrApi = scriptTag && typeof scriptTag.getAttribute === 'function'
      ? scriptTag.getAttribute('data-api')
      : '';
    if (attrApi) {
      apiBase = attrApi;
    } else {
      const queryApi = url ? apiOrigin(url.searchParams.get('api')) : '';
      if (queryApi) apiBase = queryApi;
      else if (url) apiBase = url.origin;
    }
    return { siteKey: siteKey, apiBase: apiBase };
  }

  function withSite(url, siteKey) {
    const key = validSiteKey(siteKey);
    if (!key) return url;
    return url + (String(url).indexOf('?') === -1 ? '?' : '&') + 'site=' + encodeURIComponent(key);
  }

  function withQaQuery(url, flagged) {
    if (!flagged) return url;
    return url + (String(url).indexOf('?') === -1 ? '?' : '&') + 'pivit_qa=1';
  }

  function matchUrlGoal(pattern, href, matchType) {
    const type = matchType || 'contains';
    const pat = String(pattern || '');
    const url = String(href || '');
    if (!pat) return false;
    if (type === 'contains') return url.indexOf(pat) !== -1;
    if (type === 'regex') {
      if (!isSafeRegex(pat)) return false;
      try { return new RegExp(pat).test(url.slice(0, 2000)); } catch (e) { return false; }
    }
    if (type !== 'exact' && type !== 'starts_with') return false;
    const left = stripEdge(pat);
    const candidates = urlCandidates(url);
    for (let i = 0; i < candidates.length; i++) {
      const right = stripEdge(candidates[i]);
      if (type === 'exact' && sameEdge(left, right)) return true;
      if (type === 'starts_with' && startsEdge(left, right)) return true;
    }
    return false;
  }

  // Keep this pattern in step with src/ga4.js. A measurement ID is G- plus
  // 6 to 12 letters or digits. Empty is '', anything else that is not an ID
  // is null.
  function normaliseGa4MeasurementId(value) {
    if (value == null) return '';
    const text = String(value).trim().toUpperCase();
    if (!text) return '';
    if (!/^G-[A-Z0-9]{6,12}$/.test(text)) return null;
    return text;
  }

  function ga4Text(value) {
    return String(value == null ? '' : value).replace(/[\r\n\t]+/g, ' ').trim();
  }

  function clipGa4(value) {
    const text = ga4Text(value);
    return text.length > 100 ? text.slice(0, 100) : text;
  }

  // test name(test id):variant name(variant id). GA4 keeps 100 characters.
  // When the names do not fit, they are shortened and the ids stay.
  function expVariantString(experimentName, experimentId, variantName, variantId) {
    const expName = ga4Text(experimentName);
    const expId = ga4Text(experimentId);
    const varName = ga4Text(variantName);
    const varId = ga4Text(variantId);
    const full = expName + '(' + expId + '):' + varName + '(' + varId + ')';
    if (full.length <= 100) return full;
    const overhead = expId.length + varId.length + 5;
    const room = 100 - overhead;
    if (room < 2) {
      const compact = expId + ':' + varId;
      return compact.length <= 100 ? compact : compact.slice(0, 100);
    }
    const leftRoom = Math.ceil(room / 2);
    const rightRoom = room - leftRoom;
    return expName.slice(0, leftRoom) + '(' + expId + '):' + varName.slice(0, rightRoom) + '(' + varId + ')';
  }

  function pageViewKey(href) {
    const raw = href == null ? '' : String(href);
    try {
      const url = new URL(raw, 'https://pivitlab.invalid');
      return url.pathname + url.search + url.hash;
    } catch (err) {
      return raw;
    }
  }

  function analyticsStorageFromEntry(entry) {
    if (!entry || typeof entry !== 'object') return '';
    const params = entry[2];
    if (entry[0] === 'consent' && params && typeof params === 'object') {
      if (params.analytics_storage === 'granted' || params.analytics_storage === 'denied') {
        return params.analytics_storage;
      }
    }
    if ((entry[0] === 'consent' || entry.event === 'gtm.init_consent')
      && (entry.analytics_storage === 'granted' || entry.analytics_storage === 'denied')) {
      return entry.analytics_storage;
    }
    return '';
  }

  // granted, denied, or unknown. Unknown means Consent Mode is not in use.
  // The resolved Google tag state wins when it is present. Otherwise the
  // latest consent command already on dataLayer wins.
  function analyticsStorageState(win) {
    const ics = win && win.google_tag_data && win.google_tag_data.ics;
    const entries = ics && ics.entries;
    const item = entries && entries.analytics_storage;
    if (item && typeof item === 'object') {
      const raw = item.update != null && item.update !== '' ? item.update : item.default;
      if (raw === 'granted' || raw === true) return 'granted';
      if (raw === 'denied' || raw === false) return 'denied';
    }
    const dataLayer = win && win.dataLayer;
    if (!Array.isArray(dataLayer)) return 'unknown';
    let state = 'unknown';
    for (let i = 0; i < dataLayer.length; i++) {
      const value = analyticsStorageFromEntry(dataLayer[i]);
      if (value) state = value;
    }
    return state;
  }

  function analyticsConsentAllows(win) {
    return analyticsStorageState(win) !== 'denied';
  }

  function gtmContainerKey(name) {
    return String(name || '').indexOf('GTM-') === 0;
  }

  function gtmScriptSrc(src) {
    const value = String(src || '');
    return value.indexOf('gtm.js') !== -1 && value.indexOf('id=GTM-') !== -1;
  }

  function gtmNoscriptSrc(src) {
    const value = String(src || '');
    return value.indexOf('ns.html') !== -1 && value.indexOf('id=GTM-') !== -1;
  }

  function gtmInline(text) {
    const value = String(text || '');
    return value.indexOf('gtm.js') !== -1 && value.indexOf('GTM-') !== -1;
  }

  function nodeSrc(node) {
    if (!node) return '';
    if (node.src) return String(node.src);
    if (typeof node.getAttribute === 'function') {
      const attr = node.getAttribute('src');
      if (attr) return String(attr);
    }
    return '';
  }

  // Tag Manager is a GTM- container, the gtm.js snippet, or the noscript
  // iframe. A gtag.js tag uses a G- id and is not Tag Manager.
  function gtmOnPage(win) {
    if (!win) return false;
    try {
      const manager = win.google_tag_manager;
      if (manager && typeof manager === 'object') {
        const keys = Object.keys(manager);
        for (let i = 0; i < keys.length; i++) {
          if (gtmContainerKey(keys[i])) return true;
        }
      }
      const doc = win.document;
      if (!doc || typeof doc.getElementsByTagName !== 'function') return false;
      const scripts = doc.getElementsByTagName('script');
      for (let i = 0; scripts && i < scripts.length; i++) {
        const node = scripts[i];
        const src = nodeSrc(node);
        if (gtmScriptSrc(src)) return true;
        if (!src && gtmInline(node && (node.text || node.textContent))) return true;
      }
      const frames = doc.getElementsByTagName('iframe');
      for (let i = 0; frames && i < frames.length; i++) {
        if (gtmNoscriptSrc(nodeSrc(frames[i]))) return true;
      }
    } catch (err) {
      return false;
    }
    return false;
  }

  // Tag Manager gets a plain dataLayer object. gtag('event', name, params)
  // pushes an arguments list, so Data Layer Variables cannot read the fields.
  // gtag.js with no Tag Manager still uses gtag. Never both, and never
  // creates gtag or dataLayer.
  function ga4Transport(win) {
    if (!win) return null;
    if (gtmOnPage(win)) return Array.isArray(win.dataLayer) ? 'dataLayer' : null;
    if (typeof win.gtag === 'function') return 'gtag';
    if (Array.isArray(win.dataLayer)) return 'dataLayer';
    return null;
  }

  function planExperienceImpressions(input) {
    const opts = input || {};
    function none(reason) { return { events: [], reason: reason }; }
    if (opts.preview === true || opts.testTraffic === true) return none('not-live');
    if (opts.consentAllows !== true) return none('consent');
    if (opts.transport !== 'gtag' && opts.transport !== 'dataLayer') return none('no-transport');
    const ga4 = opts.ga4;
    if (!ga4 || ga4.enabled === false) return none('disabled');
    const measurementId = normaliseGa4MeasurementId(ga4.measurement_id);
    if (!measurementId) return none('measurement-id');
    const pageKey = opts.pageKey == null ? '' : String(opts.pageKey);
    const sent = opts.sent || {};
    const seen = Object.create(null);
    const events = [];
    const experiments = opts.experiments || [];
    const assignments = opts.assignments || {};
    for (let i = 0; i < experiments.length; i++) {
      const experiment = experiments[i];
      if (!experiment || experiment.id == null || experiment.id === '') continue;
      if (experiment.ga4_enabled === false) continue;
      const assigned = assignments[experiment.id];
      if (assigned == null || assigned === '') continue;
      const variants = experiment.variants || [];
      let variant = null;
      for (let v = 0; v < variants.length; v++) {
        if (variants[v] && variants[v].id === assigned) {
          variant = variants[v];
          break;
        }
      }
      if (!variant) continue;
      const dedupeKey = String(experiment.id) + '\n' + String(variant.id) + '\n' + pageKey;
      if (sent[dedupeKey] || seen[dedupeKey]) continue;
      seen[dedupeKey] = 1;
      events.push({
        transport: opts.transport,
        measurement_id: measurementId,
        name: 'experience_impression',
        dedupeKey: dedupeKey,
        params: {
          exp_variant_string: expVariantString(experiment.name, experiment.id, variant.name, variant.id),
          experiment_id: clipGa4(experiment.id),
          experiment_name: clipGa4(experiment.name),
          variant_id: clipGa4(variant.id),
          variant_name: clipGa4(variant.name),
          send_to: measurementId,
        },
      });
    }
    return { events: events, reason: events.length ? 'ok' : 'none' };
  }

  function deliverExperienceImpression(win, event) {
    if (!win || !event || !event.params) return false;
    if (event.transport === 'gtag' && typeof win.gtag === 'function') {
      win.gtag('event', 'experience_impression', event.params);
      return true;
    }
    if (event.transport === 'dataLayer' && Array.isArray(win.dataLayer)) {
      const payload = { event: 'experience_impression' };
      const params = event.params;
      for (const key in params) {
        if (Object.prototype.hasOwnProperty.call(params, key)) payload[key] = params[key];
      }
      win.dataLayer.push(payload);
      return true;
    }
    return false;
  }

  function markImpressionsSent(sent, events) {
    const book = sent || Object.create(null);
    const list = events || [];
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].dedupeKey) book[list[i].dedupeKey] = 1;
    }
    return book;
  }

  // Marks each event before it is delivered, and ignores a nested call.
  // gtag itself pushes onto dataLayer, which would otherwise send the rest
  // of the list a second time.
  function sendPlannedImpressions(win, planned, sent, state) {
    const gate = state || {};
    if (gate.busy) return 0;
    gate.busy = true;
    let sentCount = 0;
    try {
      const events = (planned && planned.events) || [];
      for (let i = 0; i < events.length; i++) {
        const event = events[i];
        if (!event || !event.dedupeKey) continue;
        markImpressionsSent(sent, [event]);
        let ok = false;
        try {
          ok = deliverExperienceImpression(win, event) === true;
        } catch (err) {
          ok = false;
        }
        if (!ok && sent) delete sent[event.dedupeKey];
        if (ok) sentCount += 1;
      }
    } finally {
      gate.busy = false;
    }
    return sentCount;
  }

  function watchAnalyticsConsent(win, onAllow) {
    if (!win || typeof onAllow !== 'function' || !Array.isArray(win.dataLayer)) return false;
    const current = win.dataLayer.push;
    if (typeof current === 'function' && current.__pivitGa4Watch) return true;
    const original = typeof current === 'function' ? current : Array.prototype.push;
    function wrapped() {
      const result = original.apply(win.dataLayer, arguments);
      try {
        if (analyticsConsentAllows(win)) onAllow();
      } catch (err) { /* the page's dataLayer still received the push */ }
      return result;
    }
    wrapped.__pivitGa4Watch = true;
    try {
      win.dataLayer.push = wrapped;
    } catch (err) {
      return false;
    }
    return true;
  }

  // Missing, empty, or anything other than "off" keeps the address check on.
  function spaNavigationEnabled(script) {
    if (!script || typeof script.getAttribute !== 'function') return true;
    const raw = script.getAttribute('data-spa');
    if (raw == null) return true;
    return String(raw).trim().toLowerCase() !== 'off';
  }

  // Edit and preview are a full-load handoff. They do not enrol on a later
  // address change. data-spa="off" keeps tests and URL goals on the full load.
  function spaRecheckAllowed(mode, script) {
    if (mode && (mode.type === 'edit' || mode.type === 'preview')) return false;
    return spaNavigationEnabled(script);
  }

  // apiBase and siteKey are filled in by tests. A page call leaves them out
  // and uses the snippet tag's own API origin and site key.
  function publicExperimentsUrl(href, testTraffic, apiBase, siteKey) {
    const base = arguments.length >= 3 ? apiBase : API_BASE;
    const site = arguments.length >= 4 ? siteKey : SITE_KEY;
    const page = encodeURIComponent(href == null ? '' : String(href));
    return api.withQaQuery(api.withSite(`${base}/api/experiments?url=${page}`, site), !!testTraffic);
  }

  // Drops a response when a newer address change has already started, or
  // when the visitor has moved on from the address that was requested.
  function createNavigationGate() {
    let ticket = 0;
    return {
      start: function () {
        ticket += 1;
        return ticket;
      },
      current: function (token, href, currentHref) {
        if (token !== ticket) return false;
        return pageViewKey(href) === pageViewKey(currentHref);
      },
    };
  }

  function createRouteSession(options) {
    const opts = options || {};
    const applied = opts.applied || Object.create(null);
    const debounceMs = opts.debounceMs == null ? SPA_DEBOUNCE_MS : opts.debounceMs;
    const setTimer = opts.setTimer || function (fn, ms) { return setTimeout(fn, ms); };
    const clearTimer = opts.clearTimer || function (id) { clearTimeout(id); };
    let handledKey = opts.initialKey == null ? '' : String(opts.initialKey);
    let timer = null;
    let generation = 0;

    function schedule() {
      if (timer != null) {
        clearTimer(timer);
        timer = null;
      }
      const generationAtSchedule = ++generation;
      timer = setTimer(function () {
        timer = null;
        if (generationAtSchedule !== generation) return;
        let href = '';
        try {
          href = typeof opts.currentHref === 'function' ? opts.currentHref() : '';
        } catch (err) {
          return;
        }
        const pageKey = pageViewKey(href);
        if (!pageKey || pageKey === handledKey) return;
        handledKey = pageKey;
        if (typeof opts.onChange !== 'function') return;
        try { opts.onChange(href, pageKey); }
        catch (err) { /* a later address change can still run */ }
      }, debounceMs);
    }

    return { applied: applied, schedule: schedule };
  }

  function startSpaRecheck(win, hooks) {
    const h = hooks || {};
    if (!spaRecheckAllowed(h.mode, h.script)) return { enabled: false, session: null };
    if (!win || !win.history) return { enabled: false, session: null };
    const initialHref = h.initialHref || (win.location && win.location.href) || '';
    const session = createRouteSession({
      applied: h.applied,
      debounceMs: h.debounceMs,
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      initialKey: pageViewKey(initialHref),
      currentHref: function () { return win.location && win.location.href; },
      onChange: h.onNavigate,
    });
    const bound = bindSpaRouteChanges(win, function () { session.schedule(); });
    if (!bound) return { enabled: false, session: session };
    return { enabled: true, session: session };
  }

  // Enrols tests that are not already applied on this document. A second call
  // with the same experiment sends no view, applies nothing, and does not
  // wire the click goal again. Page JavaScript stays on the document mark
  // inside the applier, so it cannot run a second time either.
  function applyMatchingExperiments(input) {
    const opts = input || {};
    const experiments = opts.experiments || [];
    const applied = opts.applied || Object.create(null);
    const enrolledThisView = opts.enrolledThisView || Object.create(null);
    const doc = opts.document;
    const storage = opts.storage;
    const visitorId = opts.visitorId;
    const qa = !!opts.qaOn;
    const href = opts.href || '';
    const waiting = [];
    const views = [];

    function storedAssignment(experimentId) {
      if (!storage || typeof storage.getItem !== 'function') {
        try {
          return typeof localStorage !== 'undefined'
            ? localStorage.getItem(ASSIGNMENT_PREFIX + experimentId)
            : null;
        } catch (err) {
          return null;
        }
      }
      try { return storage.getItem(ASSIGNMENT_PREFIX + experimentId); }
      catch (err) { return null; }
    }

    function enrolOne(experiment) {
      if (!experiment || experiment.id == null || experiment.id === '') return { reason: 'missing' };
      if (applied[experiment.id]) return { reason: 'already' };
      if (!mayBucketExperiment(experiment, visitorId, qa)) return { reason: 'demo' };
      if (!experiment.variants || experiment.variants.length === 0) return { reason: 'no-variants' };
      const selector = elementSelectorOf(experiment);
      const query = activationDelays(experiment)
        ? activationQuery(doc, experiment)
        : elementQuery(doc, selector);
      if (query.state === 'invalid') return { reason: 'invalid' };
      if (query.state === 'missing') return { reason: 'waiting' };
      const stored = storedAssignment(experiment.id);
      const variant = pickVariant(experiment, visitorId, storage);
      if (!variant) return { reason: 'no-variant' };
      applied[experiment.id] = 1;
      if (!stored) enrolledThisView[experiment.id] = 1;
      let outcome = null;
      if (typeof opts.apply === 'function') outcome = opts.apply(variant, experiment);
      else outcome = applyVariantChanges(variant);
      const changeApplied = outcome && (outcome.ok === true || outcome.ok === false) ? outcome.ok : undefined;
      const goalList = goalsFor(experiment, variant);
      if (typeof opts.send === 'function') opts.send(experiment.id, variant.id, visitorId, 'view', null, changeApplied);
      else sendEvent(experiment.id, variant.id, visitorId, 'view', null, changeApplied);
      views.push(experiment.id);
      if (typeof opts.wire === 'function') opts.wire(experiment.id, variant.id, visitorId, goalList);
      else wireConversionTracking(experiment.id, variant.id, visitorId, goalList, experiment.datalayer_events !== false);
      if (typeof opts.report === 'function') opts.report(experiment, href);
      else reportExperienceImpressions([experiment], href);
      return { reason: 'applied', variant: variant };
    }

    experiments.forEach(function (experiment) {
      const result = enrolOne(experiment);
      if (result && result.reason === 'waiting') waiting.push(experiment);
    });
    return { waiting: waiting, views: views, applied: applied, enrolledThisView: enrolledThisView };
  }

  // One pass for a new address: apply what is new, then report impressions
  // for every test that matches this address. The second report is how an
  // already-applied test tells GA4 about the new address. Dedupe keeps the
  // test that was just applied from being sent twice.
  function deliverNavigation(input) {
    const opts = input || {};
    const enrolledThisView = opts.enrolledThisView || Object.create(null);
    const appliedResult = applyMatchingExperiments({
      experiments: opts.experiments,
      href: opts.href,
      document: opts.document,
      storage: opts.storage,
      visitorId: opts.visitorId,
      qaOn: opts.qaOn,
      applied: opts.applied,
      enrolledThisView: enrolledThisView,
      apply: opts.apply,
      send: opts.send,
      wire: opts.wire,
      report: opts.reportOne,
    });
    if (typeof opts.reportAll === 'function') opts.reportAll(opts.experiments || [], opts.href);
    return {
      applied: appliedResult,
      enrolledThisView: enrolledThisView,
      waiting: appliedResult.waiting,
      views: appliedResult.views,
    };
  }

  // Keep the editor's ab_edit and token on whatever address a single-page
  // app passes to pushState or replaceState. A missing URL argument is left
  // alone. A different origin is left alone: pushState cannot go there, and
  // the token must not be copied onto it. The hash and the site's own query
  // parameters stay.
  function urlWithEditParams(nextUrl, currentHref, variantId, token) {
    if (!variantId || !token || nextUrl == null) return nextUrl;
    let current;
    try { current = new URL(String(currentHref || ''), 'https://pivitlab.invalid'); }
    catch (err) { return nextUrl; }
    let raw = nextUrl;
    if (typeof nextUrl === 'object') {
      raw = typeof nextUrl.href === 'string' ? nextUrl.href : String(nextUrl);
    }
    let target;
    try { target = new URL(String(raw), current.href); }
    catch (err) { return nextUrl; }
    if (target.origin !== current.origin) return nextUrl;
    target.searchParams.set('ab_edit', String(variantId));
    target.searchParams.set('token', String(token));
    return target.pathname + target.search + target.hash;
  }

  function bindEditHistory(win, variantId, token) {
    if (!win || !variantId || !token || !win.history) return false;
    if (win.__pivitEditHistory) return true;
    function wrap(name) {
      const original = win.history[name];
      if (typeof original !== 'function' || original.__pivitEditHistory) return;
      function wrapped(state, title, url) {
        if (arguments.length < 3 || url == null) return original.call(win.history, state, title);
        const next = urlWithEditParams(url, win.location && win.location.href, variantId, token);
        return original.call(win.history, state, title, next);
      }
      wrapped.__pivitEditHistory = true;
      try { win.history[name] = wrapped; }
      catch (err) { /* the browser's own history stays as it was */ }
    }
    wrap('pushState');
    wrap('replaceState');
    try { win.__pivitEditHistory = { variantId: String(variantId), token: String(token) }; }
    catch (err) { /* the wrappers are still in place for this document */ }
    return true;
  }

  function stepsNoteLabel(note) {
    const text = String(note == null ? '' : note).replace(/\s+/g, ' ').trim();
    if (!text) return '';
    return 'Steps: ' + text;
  }

  function mountStepsNote(doc, note) {
    const label = stepsNoteLabel(note);
    if (!doc || typeof doc.createElement !== 'function' || !label) return null;
    let el = typeof doc.getElementById === 'function' ? doc.getElementById('pivit-steps-note') : null;
    if (!el) {
      el = doc.createElement('div');
      if (el.setAttribute) {
        el.setAttribute('id', 'pivit-steps-note');
        el.setAttribute('role', 'note');
      } else {
        el.id = 'pivit-steps-note';
      }
      if (el.style) {
        el.style.position = 'fixed';
        el.style.top = '0';
        el.style.left = '0';
        el.style.right = '0';
        el.style.zIndex = '2147483646';
        el.style.background = '#f4f1ff';
        el.style.color = '#131723';
        el.style.padding = '10px 16px';
        el.style.font = '14px/1.4 -apple-system, "Segoe UI", Roboto, sans-serif';
        el.style.boxShadow = '0 2px 8px rgba(19,23,35,0.12)';
      }
      const parent = doc.body || doc.documentElement;
      if (!parent || typeof parent.appendChild !== 'function') return null;
      parent.appendChild(el);
    }
    el.textContent = label;
    return el;
  }

  function bindSpaRouteChanges(win, onChange) {
    if (!win || typeof onChange !== 'function' || !win.history) return false;
    if (win.__pivitSpaBound) return true;
    let last = pageViewKey(win.location && win.location.href);
    function fire() {
      let next = '';
      try { next = pageViewKey(win.location && win.location.href); }
      catch (err) { return; }
      if (next === last) return;
      last = next;
      try { onChange(next); }
      catch (err) { /* a later navigation can still report */ }
    }
    function wrap(name) {
      const original = win.history[name];
      if (typeof original !== 'function' || original.__pivitSpa) return;
      function wrapped() {
        const result = original.apply(win.history, arguments);
        fire();
        return result;
      }
      wrapped.__pivitSpa = true;
      try { win.history[name] = wrapped; }
      catch (err) { /* the browser's own history stays as it was */ }
    }
    wrap('pushState');
    wrap('replaceState');
    if (typeof win.addEventListener === 'function') {
      win.addEventListener('popstate', fire);
      win.addEventListener('hashchange', fire);
    }
    try { win.__pivitSpaBound = true; }
    catch (err) { /* the listeners are still in place for this document */ }
    return true;
  }

  // Signals page views. A/B test events are never sampled. Sampling here
  // applies only to these page views, with the same visitor split as
  // sampleUnit in src/signals.js, so a visitor this file sends is a visitor
  // ingest keeps. The daily counts are scaled back by 1/sample_rate.
  // Consent is hasTrackingConsent(), checked by reportSignalsNow before
  // any visitor id is read. A false result means send nothing and do not read or write a visitor id.
  // The snippet still decides consent on the full page load and does not
  // watch the banner after that.
  function signalsToken(value) {
    if (value == null) return '';
    const text = String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!text || text.indexOf('@') !== -1) return '';
    return text.length > 80 ? text.slice(0, 80) : text;
  }

  function signalsVisitorId(value) {
    if (value == null || value === '') return '';
    const id = String(value).trim();
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) return '';
    return id;
  }

  function signalsDeviceClass(width) {
    const n = Number(width);
    if (!Number.isFinite(n) || !(n > 0)) return 'desktop';
    if (n < 768) return 'mobile';
    if (n < 1024) return 'tablet';
    return 'desktop';
  }

  function signalsReferrerHost(referrer, pageHref) {
    if (referrer == null || referrer === '') return '';
    const raw = String(referrer).trim();
    if (!raw || raw.length > 2000) return '';
    let ref;
    try { ref = new URL(raw); }
    catch (err) { return ''; }
    if (ref.protocol !== 'http:' && ref.protocol !== 'https:') return '';
    let page = null;
    try { page = new URL(String(pageHref || ''), ref); }
    catch (err) { page = null; }
    if (page && ref.origin === page.origin) return '';
    const host = ref.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return '';
    return host.length > 253 ? host.slice(0, 253) : host;
  }

  function signalsPathFields(href) {
    let url;
    try { url = new URL(String(href || ''), 'https://pivitlab.invalid'); }
    catch (err) { return null; }
    let path = url.pathname || '/';
    if (path.charAt(0) !== '/') path = '/' + path;
    path = path.replace(/[\u0000-\u001f\u007f]/g, '');
    if (!path) return null;
    if (path.length > 200) path = path.slice(0, 200);
    return {
      path: path,
      utm_source: signalsToken(url.searchParams.get('utm_source')),
      utm_medium: signalsToken(url.searchParams.get('utm_medium')),
      utm_campaign: signalsToken(url.searchParams.get('utm_campaign')),
    };
  }

  // Missing, off, or an unreadable rate means send nothing. A cached older
  // experiments response has no signals field, so it takes this path.
  function signalsConfigFrom(data) {
    const signals = data && data.signals;
    if (!signals || typeof signals !== 'object' || Array.isArray(signals)) return null;
    if (signals.enabled !== true) return null;
    const rate = Number(signals.sample_rate);
    if (!Number.isFinite(rate) || !(rate > 0) || rate > 1) return null;
    return { enabled: true, sample_rate: rate };
  }

  function sha256Bytes(message) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const bytes = [];
    const text = String(message);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    const bitLength = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    const high = Math.floor(bitLength / 4294967296);
    const low = bitLength >>> 0;
    for (let shift = 24; shift >= 0; shift -= 8) bytes.push((high >>> shift) & 0xff);
    for (let shift = 24; shift >= 0; shift -= 8) bytes.push((low >>> shift) & 0xff);
    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    for (let offset = 0; offset < bytes.length; offset += 64) {
      const w = new Array(64);
      for (let i = 0; i < 16; i++) {
        const j = offset + i * 4;
        w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
        const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      let f = h5;
      let g = h6;
      let h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
        const ch = ((e & f) ^ ((~e) & g)) >>> 0;
        const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
        const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        const temp2 = (S0 + maj) >>> 0;
        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
      h5 = (h5 + f) >>> 0;
      h6 = (h6 + g) >>> 0;
      h7 = (h7 + h) >>> 0;
    }
    const out = [];
    const words = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      out.push((word >>> 24) & 0xff, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff);
    }
    return out;
  }

  function signalsSampleUnit(key) {
    const bytes = sha256Bytes(key);
    const n = (((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0);
    return n / 4294967296;
  }

  function signalsKeepPageview(visitorId, rate) {
    const sample = Number(rate);
    if (!Number.isFinite(sample) || !(sample > 0)) return false;
    if (sample >= 1) return true;
    const id = signalsVisitorId(visitorId);
    if (!id) return false;
    return signalsSampleUnit(id) < sample;
  }

  // Returns the beacon body, or null when this page view must not be sent.
  // Callers pass consent from hasTrackingConsent(). This helper does not
  // read storage. Preview, the editor, device preview and test traffic
  // are dropped here so a later change cannot send them by forgetting a check.
  function signalsPageviewBody(input) {
    try {
      const opts = input || {};
      if (opts.consent !== true) return null;
      if (opts.preview === true || opts.edit === true || opts.devicePreview === true) return null;
      if (opts.testTraffic === true) return null;
      const config = opts.config;
      if (!config || config.enabled !== true) return null;
      const rate = Number(config.sample_rate);
      if (!Number.isFinite(rate) || !(rate > 0) || rate > 1) return null;
      const visitorId = signalsVisitorId(opts.visitorId);
      if (!visitorId || visitorId.indexOf('v_pt') === 0) return null;
      if (!signalsKeepPageview(visitorId, rate)) return null;
      const site = opts.site == null ? '' : String(opts.site).trim();
      if (!site) return null;
      const fields = signalsPathFields(opts.href);
      if (!fields) return null;
      return {
        site: site,
        path: fields.path,
        referrer: signalsReferrerHost(opts.referrer, opts.href),
        utm_source: fields.utm_source,
        utm_medium: fields.utm_medium,
        utm_campaign: fields.utm_campaign,
        device: signalsDeviceClass(opts.width),
        visitor_id: visitorId,
      };
    } catch (err) {
      return null;
    }
  }

  function deliverSignalsPageview(apiBase, body, transport) {
    let payload = '';
    try { payload = JSON.stringify(body); }
    catch (err) { return false; }
    if (!payload) return false;
    const url = String(apiBase || '').replace(/\/$/, '') + '/api/signals/pv';
    const via = transport || {};
    let beacon = null;
    if (typeof via.sendBeacon === 'function') beacon = via.sendBeacon;
    else if (typeof navigator !== 'undefined' && navigator && typeof navigator.sendBeacon === 'function') {
      beacon = function (target, data) { return navigator.sendBeacon(target, data); };
    }
    if (beacon) {
      try {
        let data = payload;
        try {
          if (typeof Blob === 'function') data = new Blob([payload], { type: 'application/json' });
        } catch (err) { data = payload; }
        if (beacon(url, data) !== false) return true;
      } catch (err) { /* fetch with keepalive is the fallback */ }
    }
    const fetchFn = typeof via.fetch === 'function'
      ? via.fetch
      : (typeof fetch === 'function' ? fetch : null);
    if (typeof fetchFn !== 'function') return false;
    try {
      Promise.resolve(fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      })).catch(function () {});
      return true;
    } catch (err) {
      return false;
    }
  }

  function createSignalsReporter() {
    const sent = Object.create(null);
    let config = null;
    return {
      remember: function (data) {
        try { config = signalsConfigFrom(data); }
        catch (err) { config = null; }
      },
      report: function (input) {
        try {
          const page = input || {};
          const href = page.href == null ? '' : String(page.href);
          const key = pageViewKey(href);
          if (!key || sent[key]) return null;
          const body = signalsPageviewBody({
            config: page.config === undefined ? config : page.config,
            consent: page.consent,
            preview: page.preview,
            edit: page.edit,
            devicePreview: page.devicePreview,
            testTraffic: page.testTraffic,
            href: href,
            referrer: page.referrer,
            visitorId: page.visitorId,
            width: page.width,
            site: page.site,
          });
          if (!body) return null;
          sent[key] = 1;
          try { deliverSignalsPageview(page.apiBase, body, page.transport); }
          catch (err) { /* the address is already counted, and is not retried */ }
          return body;
        } catch (err) {
          return null;
        }
      },
    };
  }

  function signalsStoredVisitorId() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage || typeof localStorage.getItem !== 'function') return '';
      return localStorage.getItem(VISITOR_KEY) || '';
    } catch (err) {
      return '';
    }
  }

  // Consent is decided on the full page load. A visitor without it never
  // reaches the live call, and this file does not watch the banner for a
  // later grant or denial. This change does not add that watch.
  function reportSignalsNow(href) {
    try {
      if (!hasTrackingConsent()) return null;
      const pageHref = href == null ? ((window.location && window.location.href) || '') : String(href);
      const mode = modeFromHref(pageHref);
      let devicePreview = false;
      if (mode.type === 'preview') {
        try {
          const params = new URL(pageHref, 'https://pivitlab.invalid').searchParams;
          devicePreview = !!previewDevice(lastQuery(params, 'pivit_device'));
        } catch (err) { devicePreview = false; }
      }
      let referrer = '';
      try { referrer = (typeof document !== 'undefined' && document.referrer) || ''; }
      catch (err) { referrer = ''; }
      let width = 0;
      try {
        width = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0;
      } catch (err) { width = 0; }
      return signalsReporter.report({
        consent: true,
        preview: mode.type === 'preview',
        edit: mode.type === 'edit',
        devicePreview: devicePreview,
        testTraffic: visitorLooksLikeTest(),
        href: pageHref,
        referrer: referrer,
        visitorId: signalsStoredVisitorId(),
        width: width,
        site: SITE_KEY,
        apiBase: API_BASE,
      });
    } catch (err) {
      return null;
    }
  }

  function scheduleSignalsPageview(href) {
    const pageHref = href;
    try {
      const timer = setTimeout(function () {
        reportSignalsNow(pageHref);
      }, 0);
      if (timer && typeof timer.unref === 'function') {
        try { timer.unref(); } catch (err) { /* browser timer */ }
      }
    } catch (err) {
      reportSignalsNow(pageHref);
    }
  }

  // Hoisted. Node can require this file and read the return value; the boot
  // above returns first when there is no document.
  function buildPivitRuntime() {
  const STATE_EXACT = {
    active: 1, hover: 1, focus: 1, focused: 1, selected: 1, open: 1, opened: 1,
    closed: 1, disabled: 1, hidden: 1, visible: 1, current: 1, show: 1, shown: 1,
    hide: 1, loading: 1, loaded: 1, error: 1, success: 1, animating: 1, animated: 1,
    entering: 1, leaving: 1, entered: 1, exited: 1, collapsed: 1, expanded: 1,
    checked: 1, pressed: 1,
  };
  const WATCH_TYPES = {
    text: 1, html: 1, show: 1, attr: 1, js: 1, remove: 1, duplicate: 1,
    insert_before: 1, insert_after: 1, replace: 1,
  };
  const MARK = 'data-pivit-applied';

  function cssEscape(str) {
    const s = String(str);
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(s);
    return s.replace(/([^a-zA-Z0-9_-])/g, '\\$1');
  }

  function isStateClass(cls) {
    const c = String(cls).toLowerCase();
    if (STATE_EXACT[c]) return true;
    if (/^(is|has|js|u|state)-/.test(c)) return true;
    if (/--(?:active|open|opened|selected|hover|focus|focused|disabled|loading|visible|hidden|current|animated|animating|entered|leaving)$/.test(c)) return true;
    if (/-(?:active|open|opened|selected|hover|focus|focused|disabled|loading|visible|hidden|current|animated|animating)$/.test(c)) return true;
    return false;
  }

  // Obviously generated: emotion, styled-components, CSS-module hashes,
  // long hex, Shopify section ids. A stable class alongside one of these
  // wins; a hash is only used when the element has nothing more stable.
  function isGeneratedClass(cls) {
    const c = String(cls);
    if (/^css-[A-Za-z0-9_-]+$/.test(c)) return true;
    if (/^sc-[A-Za-z0-9]+$/.test(c)) return true;
    if (/^jsx-\d+$/.test(c)) return true;
    if (/^svelte-[a-z0-9]{3,}$/.test(c)) return true;
    if (/^emotion-/.test(c)) return true;
    if (/^go\d{4,}$/.test(c)) return true;
    if (/shopify-section-|template--\d+/i.test(c)) return true;
    if (/[a-f0-9]{8,}/i.test(c)) return true;
    const tail = c.split('__').pop();
    if (c.indexOf('__') !== -1 && tail !== c && tail.length >= 5 && /[0-9]/.test(tail) && /[A-Za-z]/.test(tail) && /^[A-Za-z0-9]+$/.test(tail)) return true;
    const under = c.lastIndexOf('_');
    if (under > 0) {
      const suf = c.slice(under + 1);
      if (suf.length >= 6 && /[0-9]/.test(suf) && /[A-Z]/.test(suf) && /[a-z]/.test(suf) && /^[A-Za-z0-9]+$/.test(suf)) return true;
    }
    return false;
  }

  function isUnstableClass(cls) {
    return isStateClass(cls) || isGeneratedClass(cls);
  }

  function isPositionalSelector(selector) {
    return /:(?:nth-child|nth-of-type|nth-last-child|nth-last-of-type|first-child|last-child|first-of-type|last-of-type|only-child|only-of-type)\b/.test(selector || '');
  }

  // How long a change that matches nothing keeps being watched. A route
  // change can start this again. The page is not hidden for this long.
  const WATCH_LIMIT_MS = 10000;
  // Hydration and a route change may replace a positional match. Further
  // replacements on the same view stop here so a render loop cannot run on.
  const POSITIONAL_PASS_CAP = 6;
  // Observer-driven applies per change. The first pass over the page does
  // not count. A later list can still be updated; a feedback loop cannot.
  const OBSERVER_APPLY_CAP = 150;

  function classTokens(el) {
    if (!el) return [];
    let raw = '';
    if (typeof el.className === 'string') raw = el.className;
    else if (el.className && typeof el.className.baseVal === 'string') raw = el.className.baseVal;
    else if (el.getAttribute) raw = el.getAttribute('class') || '';
    return raw.trim().split(/\s+/).filter(Boolean);
  }

  function resolveQuery(doc) {
    if (doc && typeof doc.querySelectorAll === 'function') {
      return function (selector) { return doc.querySelectorAll(selector); };
    }
    // A caller that passed a body and no query cannot be checked. Do not
    // fall through to a global document, or a Node test would change shape.
    if (doc && doc.body) return null;
    if (typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function') {
      return function (selector) { return document.querySelectorAll(selector); };
    }
    return null;
  }

  function matchesOnly(queryAll, selector, el) {
    if (!queryAll || !selector) return false;
    let list;
    try { list = queryAll(selector); } catch (err) { return false; }
    if (!list || list.length !== 1) return false;
    const found = list[0] || (typeof list.item === 'function' ? list.item(0) : null);
    return found === el;
  }

  function attrEscape(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function dataAttrNames(el) {
    const names = [];
    if (el && typeof el.getAttributeNames === 'function') {
      el.getAttributeNames().forEach((name) => {
        if (String(name).indexOf('data-') === 0) names.push(String(name));
      });
    } else if (el && el.attributes) {
      Object.keys(el.attributes).forEach((name) => {
        if (String(name).indexOf('data-') === 0) names.push(String(name));
      });
    }
    const preferred = ['data-testid', 'data-test', 'data-id', 'data-section', 'data-section-id', 'data-cy'];
    names.sort((a, b) => {
      const ia = preferred.indexOf(a);
      const ib = preferred.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    return names;
  }

  function attrValue(el, name) {
    if (el && typeof el.getAttribute === 'function') return el.getAttribute(name);
    if (el && el.attributes && Object.prototype.hasOwnProperty.call(el.attributes, name)) return el.attributes[name];
    return null;
  }

  function elementClassSel(el) {
    const tag = String(el.tagName).toLowerCase();
    const pool = poolFor(classTokens(el));
    if (!pool.length) return tag;
    return tag + '.' + pool.map(cssEscape).join('.');
  }

  // React useId and component-library ids change between renders. A real id
  // such as #pay-now is kept.
  function isGeneratedId(id) {
    const value = String(id || '');
    if (!value) return false;
    if (value.indexOf(':') !== -1) return true;
    if (/^(?:headlessui|radix|mui-|react-|ember\d|svelte-)/i.test(value)) return true;
    if (/^[a-f0-9]{8,}$/i.test(value)) return true;
    return isGeneratedClass(value);
  }

  function usableAttr(name, value) {
    if (value == null) return false;
    const text = String(value);
    if (!text || text.length > 80) return false;
    if (String(name).indexOf('data-pivit') === 0) return false;
    if (/^data-(?:react|emotion|styled)/.test(name)) return false;
    return true;
  }

  function attrSel(tag, name, value) {
    return tag + '[' + name + '="' + attrEscape(value) + '"]';
  }

  function firstUniqueAttr(queryAll, el, names) {
    const tag = String(el.tagName).toLowerCase();
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const value = attrValue(el, name);
      if (!usableAttr(name, value)) continue;
      if (name === 'href') {
        const href = String(value).trim();
        if (href === '#' || href.indexOf('javascript:') === 0) continue;
      }
      const withTag = attrSel(tag, name, value);
      if (matchesOnly(queryAll, withTag, el)) return withTag;
      const bare = '[' + name + '="' + attrEscape(value) + '"]';
      if (matchesOnly(queryAll, bare, el)) return bare;
    }
    return '';
  }

  function semanticAttrNames(el) {
    const tag = String(el.tagName || '').toLowerCase();
    const names = ['aria-label'];
    if (tag === 'a') names.push('href');
    if (tag === 'img' || tag === 'input' || tag === 'area') names.push('alt');
    if (tag === 'input' || tag === 'textarea') names.push('placeholder');
    names.push('title');
    return names;
  }

  function anchorCandidates(el) {
    const out = [];
    if (!el || !el.tagName) return out;
    const tag = String(el.tagName).toLowerCase();
    if (el.id && !isGeneratedId(el.id)) out.push('#' + cssEscape(el.id));
    dataAttrNames(el).forEach((name) => {
      const value = attrValue(el, name);
      if (!usableAttr(name, value)) return;
      out.push(attrSel(tag, name, value));
    });
    const named = attrValue(el, 'name');
    if (usableAttr('name', named)) out.push(attrSel(tag, 'name', named));
    const pool = poolFor(classTokens(el));
    if (pool.length) out.push(tag + '.' + pool.map(cssEscape).join('.'));
    return out;
  }

  // id, data-*, name, a unique class, then aria-label / href / alt.
  // An ancestor narrows a tag that is not unique on its own (section.hero h1).
  // Empty when nothing on the page matches this element alone.
  function stableSelector(el, queryAll) {
    if (!el || !el.tagName || !queryAll) return '';
    if (el.id && !isGeneratedId(el.id)) {
      const idSel = '#' + cssEscape(el.id);
      if (matchesOnly(queryAll, idSel, el)) return idSel;
    }
    const dataHit = firstUniqueAttr(queryAll, el, dataAttrNames(el));
    if (dataHit) return dataHit;
    const nameHit = firstUniqueAttr(queryAll, el, ['name']);
    if (nameHit) return nameHit;

    const pool = poolFor(classTokens(el));
    const selfBit = elementClassSel(el);
    if (pool.length && matchesOnly(queryAll, selfBit, el)) return selfBit;

    const semanticHit = firstUniqueAttr(queryAll, el, semanticAttrNames(el));
    if (semanticHit) return semanticHit;

    const ancestors = [];
    let node = el.parentElement;
    while (node && node.nodeType === 1 && ancestors.length < 8) {
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'BODY' || tag === 'HTML') break;
      ancestors.push(node);
      node = node.parentElement;
    }
    const tail = pool.length ? selfBit : String(el.tagName).toLowerCase();
    for (let i = 0; i < ancestors.length; i++) {
      const nearList = anchorCandidates(ancestors[i]);
      for (let n = 0; n < nearList.length; n++) {
        const combined = nearList[n] + ' ' + tail;
        if (matchesOnly(queryAll, combined, el)) return combined;
      }
    }
    for (let i = 0; i < ancestors.length; i++) {
      const nearList = anchorCandidates(ancestors[i]);
      for (let j = i + 1; j < ancestors.length; j++) {
        const farList = anchorCandidates(ancestors[j]);
        for (let n = 0; n < nearList.length; n++) {
          for (let f = 0; f < farList.length; f++) {
            const combined = farList[f] + ' ' + nearList[n] + ' ' + tail;
            if (matchesOnly(queryAll, combined, el)) return combined;
          }
        }
      }
    }
    return '';
  }

  function stableCompound(node, withNth) {
    const tag = String(node.tagName).toLowerCase();
    const pool = poolFor(classTokens(node));
    let part = pool.length ? tag + '.' + pool.map(cssEscape).join('.') : tag;
    if (!withNth || !node.parentElement || !node.parentElement.children) return part;
    const siblings = Array.prototype.filter.call(node.parentElement.children, (child) => child.tagName === node.tagName);
    if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
    return part;
  }

  // Shortest path that still matches this element alone. Stable classes only.
  // nth-of-type is added on a step that would otherwise match a sibling.
  function durablePositional(el, queryAll, doc) {
    const body = (doc && doc.body) || (typeof document !== 'undefined' ? document.body : null);
    const chain = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== body && chain.length < 6) {
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'HTML') break;
      chain.unshift(node);
      node = node.parentElement;
    }
    for (let start = chain.length - 1; start >= 0; start--) {
      const slice = chain.slice(start);
      const plain = slice.map((item) => stableCompound(item, false)).join(' ');
      if (matchesOnly(queryAll, plain, el)) return plain;
      const nth = slice.map((item) => stableCompound(item, true)).join(' ');
      if (nth !== plain && matchesOnly(queryAll, nth, el)) return nth;
    }
    return '';
  }

  // The structural path. Used when no id, class chain or data attribute
  // matches this element alone, and when the page cannot be queried.
  function positionalSelector(el, doc, allowId) {
    const body = (doc && doc.body) || (typeof document !== 'undefined' ? document.body : null);
    if (!el || !el.tagName) return '';
    if (allowId && el.id) return '#' + cssEscape(el.id);
    const path = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== body) {
      let part = String(node.tagName).toLowerCase();
      if (typeof node.className === 'string' && node.className.trim()) {
        const classes = node.className.trim().split(/\s+/).slice(0, 2).map(cssEscape);
        if (classes.length) part += '.' + classes.join('.');
      }
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.prototype.filter.call(parent.children, (c) => c.tagName === node.tagName);
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
      }
      path.unshift(part);
      node = parent;
    }
    return path.join(' > ');
  }

  function uniqueSelector(el, doc) {
    if (!el || !el.tagName) return '';
    const queryAll = resolveQuery(doc);
    if (queryAll) {
      const stable = stableSelector(el, queryAll);
      if (stable) return stable;
      const durable = durablePositional(el, queryAll, doc);
      if (durable) return durable;
      return positionalSelector(el, doc, false);
    }
    return positionalSelector(el, doc, true);
  }

  function poolFor(tokens) {
    const stable = tokens.filter((c) => !isStateClass(c) && !isGeneratedClass(c));
    if (stable.length) return stable;
    return tokens.filter((c) => !isStateClass(c));
  }

  function sharedClasses(tag, pool, queryAll, descendantTag) {
    if (!queryAll) return pool.slice();
    const shared = [];
    pool.forEach((cls) => {
      const sel = descendantTag
        ? tag + '.' + cssEscape(cls) + ' ' + descendantTag
        : tag + '.' + cssEscape(cls);
      let n = 0;
      try { n = queryAll(sel).length; } catch (e) { n = 0; }
      if (n > 1) shared.push(cls);
    });
    return shared.length ? shared : pool.slice();
  }

  function nearestClassedAncestor(el) {
    let node = el.parentElement;
    while (node && node.nodeType === 1) {
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'BODY' || tag === 'HTML') break;
      if (poolFor(classTokens(node)).length) return node;
      node = node.parentElement;
    }
    return null;
  }

  // tag + the stable classes this element shares with others. State and
  // hashed classes are dropped when a real class remains. Classes that
  // match only this element are dropped when another class matches more
  // than one, so a unique hash doesn't pin the selector to one badge.
  function generaliseSelector(el, queryAll) {
    if (!el || !el.tagName) return '';
    const tag = String(el.tagName).toLowerCase();
    const pool = poolFor(classTokens(el));
    if (pool.length) {
      const use = sharedClasses(tag, pool, queryAll, null);
      return tag + '.' + use.map(cssEscape).join('.');
    }
    const ancestor = nearestClassedAncestor(el);
    if (ancestor) {
      const ptag = String(ancestor.tagName).toLowerCase();
      const ppool = poolFor(classTokens(ancestor));
      if (ppool.length) {
        const use = sharedClasses(ptag, ppool, queryAll, tag);
        return ptag + '.' + use.map(cssEscape).join('.') + ' ' + tag;
      }
    }
    return tag;
  }

  function unescapeCssIdent(token) {
    return String(token || '')
      .replace(/\\([0-9a-fA-F]{1,6})\s?/g, function (all, hex) {
        const code = parseInt(hex, 16);
        return code ? String.fromCharCode(code) : '';
      })
      .replace(/\\(.)/g, '$1');
  }

  // generated: an automatic class or id. long: a deep chain of elements.
  // positional: a short position on the page. Empty kind means it looks steady.
  function selectorStability(selector) {
    const raw = String(selector || '').trim();
    if (!raw) return { unstable: false, kind: '' };
    const re = /([#.])((?:\\[0-9a-fA-F]{1,6}\s?|\\.|[^\s#.[\]>+~:,])+)/g;
    let match;
    while ((match = re.exec(raw))) {
      const token = unescapeCssIdent(match[2]);
      if (match[1] === '#' && (isGeneratedId(token) || isGeneratedClass(token))) {
        return { unstable: true, kind: 'generated' };
      }
      if (match[1] === '.' && isGeneratedClass(token)) return { unstable: true, kind: 'generated' };
    }
    const childComb = (raw.match(/>/g) || []).length;
    const nth = (raw.match(/:nth-(?:child|of-type|last-child|last-of-type)\b/g) || []).length;
    const steps = raw.split(/\s*(?:>|\+|~)\s*|\s+/).filter(Boolean).length;
    const positional = isPositionalSelector(raw);
    if (childComb >= 3 || nth >= 2 || (positional && steps >= 5)) return { unstable: true, kind: 'long' };
    if (positional) return { unstable: true, kind: 'positional' };
    return { unstable: false, kind: '' };
  }

  function queryCount(queryAll, selector) {
    if (!queryAll || !selector) return 0;
    try {
      const list = queryAll(selector);
      return list && typeof list.length === 'number' ? list.length : 0;
    } catch (err) {
      return 0;
    }
  }

  // A steadier selector for this element when the obvious one is generated
  // or only a long path. Empty when nothing on the page is steadier.
  function steadierSelector(el, queryAll) {
    if (!el || !el.tagName || !queryAll) return '';
    const general = generaliseSelector(el, queryAll);
    if (general && !selectorStability(general).unstable) return general;
    const stable = stableSelector(el, queryAll);
    if (stable && !selectorStability(stable).unstable) return stable;
    const tag = String(el.tagName).toLowerCase();
    let node = el.parentElement;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 6) {
      const parentTag = String(node.tagName || '').toUpperCase();
      if (parentTag === 'BODY' || parentTag === 'HTML') break;
      const pool = poolFor(classTokens(node)).filter((cls) => !isGeneratedClass(cls) && !isStateClass(cls));
      if (pool.length) {
        const sel = String(node.tagName).toLowerCase() + '.' + pool.map(cssEscape).join('.') + ' ' + tag;
        if (!selectorStability(sel).unstable && queryCount(queryAll, sel) >= 1) return sel;
      }
      if (node.id && !isGeneratedId(node.id)) {
        const sel = '#' + cssEscape(node.id) + ' ' + tag;
        if (!selectorStability(sel).unstable && queryCount(queryAll, sel) >= 1) return sel;
      }
      node = node.parentElement;
      depth += 1;
    }
    return '';
  }

  function kebab(prop) {
    return String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
  }

  function selectorSafeForCss(selector) {
    return !!selector && !/[{}<>]/.test(selector);
  }

  function cssForChange(change) {
    if (!change || !change.selector) return '';
    if (isPositionalSelector(change.selector)) return '';
    if (!selectorSafeForCss(change.selector)) return '';
    // delete uses the same rule as hide. The node stays in the page, which
    // is what keeps a single-page app and the editor undo working. The
    // !important declaration wins against a later inline display, and it is
    // already in the document when a late node is painted.
    if (change.type === 'hide' || change.type === 'delete') return change.selector + '{display:none !important}';
    if (change.type !== 'style' || !change.value || typeof change.value !== 'object') return '';
    const decls = [];
    Object.keys(change.value).forEach((key) => {
      const value = change.value[key];
      if (value == null || value === '') return;
      decls.push(kebab(key) + ':' + String(value).replace(/</g, '\\3C ') + ' !important');
    });
    if (!decls.length) return '';
    return change.selector + '{' + decls.join(';') + '}';
  }

  function shouldWatch(change) {
    if (!change || !change.selector) return false;
    if (WATCH_TYPES[change.type]) return true;
    // Style and hide on a positional selector cannot use a stylesheet: the
    // rule would retarget when the page structure changes. Watch the element
    // until it appears, then stop.
    if (isPositionalSelector(change.selector) && (change.type === 'style' || change.type === 'hide')) return true;
    return false;
  }

  function decodeHtmlText(text) {
    return String(text)
      .replace(/&nbsp;/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  function parseAttrList(raw) {
    const attrs = Object.create(null);
    const re = /([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let match;
    while ((match = re.exec(String(raw || '')))) {
      const name = match[1].toLowerCase();
      let value = '';
      if (match[2] != null) value = match[2];
      else if (match[3] != null) value = match[3];
      else if (match[4] != null) value = match[4];
      attrs[name] = value;
    }
    return attrs;
  }

  function significantAttrs(attrs) {
    const out = Object.create(null);
    Object.keys(attrs).sort().forEach((name) => {
      if (name === 'class' && !String(attrs[name] || '').trim()) return;
      if (name === 'style' && !String(attrs[name] || '').trim()) return;
      if (name.indexOf('data-pivit') === 0) return;
      out[name] = attrs[name];
    });
    return out;
  }

  function sameAttrMap(a, b) {
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    for (let i = 0; i < ak.length; i++) {
      if (a[ak[i]] !== b[ak[i]]) return false;
    }
    return true;
  }

  function parseSingleElement(html) {
    const trimmed = String(html || '').trim();
    const match = trimmed.match(/^<([a-zA-Z][\w:-]*)\b([^>]*)>([\s\S]*)<\/\1>\s*$/);
    if (!match) return null;
    return { tag: match[1].toLowerCase(), attrs: parseAttrList(match[2]), inner: match[3] };
  }

  // The text, when the replacement is the same element with different text
  // and no nested tags. Null when the markup itself changed, so the editor
  // keeps a replace change. An empty string is a real text change.
  function textOnlyReplacement(originalHtml, nextHtml) {
    const original = parseSingleElement(originalHtml);
    const next = parseSingleElement(nextHtml);
    if (!original || !next) return null;
    if (original.tag !== next.tag) return null;
    if (!sameAttrMap(significantAttrs(original.attrs), significantAttrs(next.attrs))) return null;
    if (/<[a-zA-Z!/]/.test(original.inner) || /<[a-zA-Z!/]/.test(next.inner)) return null;
    const text = decodeHtmlText(next.inner);
    if (text === decodeHtmlText(original.inner)) return null;
    return text;
  }

  function changeFromHtmlEdit(selector, beforeHtml, afterHtml) {
    const text = textOnlyReplacement(beforeHtml, afterHtml);
    if (typeof text === 'string') return { selector: selector, type: 'text', value: text };
    return { selector: selector, type: 'replace', value: afterHtml };
  }

  const REPLACE_HTML_WARNING = 'This element has a form or buttons. Replacing its HTML may stop them working. Edit the text instead?';
  const ACCESSIBLE_NAME_WARNING = 'This button or link would have no name that a screen reader can read. Add some words, or keep a label on it.';

  function applyStyleProperties(el, value) {
    if (!el || !el.style || !value || typeof value !== 'object' || Array.isArray(value)) return;
    Object.keys(value).forEach((key) => {
      if (key === 'cssText' || key === 'length' || key === 'parentRule') return;
      const next = value[key];
      if (next == null || typeof next === 'function') return;
      try { el.style[key] = next; }
      catch (err) { /* leave the element as it is */ }
    });
  }

  function attrText(el, name) {
    if (!el || typeof el.getAttribute !== 'function') return '';
    const value = el.getAttribute(name);
    return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
  }

  function isNamedControl(el) {
    const tag = String(el && el.tagName || '').toLowerCase();
    if (tag === 'button' || tag === 'a') return true;
    const role = attrText(el, 'role').toLowerCase();
    if (role === 'button' || role === 'link') return true;
    if (tag === 'input') {
      const type = attrText(el, 'type').toLowerCase();
      return type === 'button' || type === 'submit' || type === 'reset' || type === 'image';
    }
    return false;
  }

  function accessibleName(el, visibleText) {
    const aria = attrText(el, 'aria-label');
    if (aria) return aria;
    if (attrText(el, 'aria-labelledby')) return attrText(el, 'aria-labelledby');
    const alt = attrText(el, 'alt');
    if (alt) return alt;
    if (el && typeof el.querySelector === 'function') {
      try {
        const nested = el.querySelector('[aria-label], img[alt], [alt]');
        if (nested) {
          const nestedName = attrText(nested, 'aria-label') || attrText(nested, 'alt');
          if (nestedName) return nestedName;
        }
      } catch (err) { /* an unreadable tree still has the element's own name */ }
    }
    const text = String(visibleText != null ? visibleText : readElementText(el)).replace(/\s+/g, ' ').trim();
    if (text) return text;
    return attrText(el, 'title');
  }

  function accessibleNameWarning(el, nextText) {
    if (!isNamedControl(el)) return '';
    if (accessibleName(el, nextText)) return '';
    return ACCESSIBLE_NAME_WARNING;
  }

  function controlNameFromParsed(parsed) {
    if (!parsed) return null;
    const tag = parsed.tag;
    const role = String((parsed.attrs && parsed.attrs.role) || '').toLowerCase();
    const type = String((parsed.attrs && parsed.attrs.type) || '').toLowerCase();
    const named = tag === 'button' || tag === 'a' || role === 'button' || role === 'link'
      || (tag === 'input' && (type === 'button' || type === 'submit' || type === 'reset' || type === 'image'));
    if (!named) return null;
    const attrs = parsed.attrs || {};
    const aria = String(attrs['aria-label'] || '').trim();
    if (aria) return aria;
    const alt = String(attrs.alt || '').trim();
    if (alt) return alt;
    const text = decodeHtmlText(String(parsed.inner || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (text) return text;
    return String(attrs.title || '').trim();
  }

  function accessibleNameWarningForHtml(html) {
    const parsed = parseSingleElement(html);
    if (!parsed) return '';
    if (controlNameFromParsed(parsed) === '') return ACCESSIBLE_NAME_WARNING;
    const re = /<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    let match;
    while ((match = re.exec(parsed.inner || ''))) {
      const inner = { tag: match[1].toLowerCase(), attrs: parseAttrList(match[2]), inner: match[3] };
      if (controlNameFromParsed(inner) === '') return ACCESSIBLE_NAME_WARNING;
    }
    return '';
  }

  function elementHasHandler(el) {
    if (!el || el.nodeType !== 1) return false;
    if (typeof el.onclick === 'function') return true;
    const names = ['onclick', 'onsubmit', 'onchange', 'oninput'];
    for (let i = 0; i < names.length; i++) {
      if (attrText(el, names[i])) return true;
    }
    const listeners = el.listeners;
    if (listeners && listeners.click && listeners.click.length) return true;
    return false;
  }

  function htmlReplaceRisk(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || '').toLowerCase();
    if (tag === 'form' || tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a') return true;
    if (elementHasHandler(el)) return true;
    try {
      if (typeof el.querySelector === 'function' && el.querySelector('form, input, textarea, select, button, a, [onclick], [onsubmit], [onchange]')) {
        return true;
      }
    } catch (err) { /* fall through to a child walk */ }
    const kids = el.children;
    if (kids && typeof kids.length === 'number') {
      for (let i = 0; i < kids.length; i++) {
        if (htmlReplaceRisk(kids[i])) return true;
      }
    }
    return false;
  }

  function replaceHtmlWarning(el) {
    return htmlReplaceRisk(el) ? REPLACE_HTML_WARNING : '';
  }

  function previewMissMessage(selectors) {
    const list = [];
    const source = Array.isArray(selectors) ? selectors : [selectors];
    source.forEach((item) => {
      const name = item == null ? '' : String(item).trim();
      if (name && list.indexOf(name) === -1) list.push(name);
    });
    if (list.length === 0) return "Change not applied: the element wasn't found on this page.";
    const positional = list.filter((name) => isPositionalSelector(name));
    if (list.length === 1) {
      if (positional.length) {
        return 'Change not applied: ' + list[0] + " follows a position on the page and didn't appear. The selector is probably wrong. Pick the element again.";
      }
      return 'Change not applied: ' + list[0] + " didn't appear. It may only show on a later step. Open that step, or pick the element again.";
    }
    if (positional.length === list.length) {
      return "Changes not applied: these follow a position on the page and didn't appear (" + list.join(', ') + '). They are probably wrong. Pick the elements again.';
    }
    return "Changes not applied: these didn't appear (" + list.join(', ') + '). They may only show on a later step. Open that step, or pick them again.';
  }

  function cssDomId(key) {
    return 'pivit-css-' + String(key).replace(/[^a-zA-Z0-9_-]/g, '-');
  }

  // One bar per document. The id is stable, so a second apply, a new applier
  // after an SPA route change, and the mutation observer all update this node
  // instead of adding another. Padding on the root matches the bar's height.
  const BANNER_ID = 'pivit-banner';
  const BANNER_STYLE_ID = 'pivit-banner-css';
  const BANNER_Z = '2147483000';
  const BANNER_FALLBACK_HEIGHT = 48;

  function londonParts(date) {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const out = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
    fmt.formatToParts(date).forEach((part) => {
      if (Object.prototype.hasOwnProperty.call(out, part.type)) out[part.type] = Number(part.value);
    });
    // A few engines report midnight as 24:00:00.
    if (out.hour === 24) out.hour = 0;
    return out;
  }

  function londonOffsetMs(date) {
    const parts = londonParts(date);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - date.getTime();
  }

  // UTC milliseconds of 00:00:00 on that Europe/London calendar date.
  // The offset is read twice so a guess that lands on the other side of a
  // clock change still resolves to the real midnight.
  function londonMidnightUtc(year, month, day) {
    const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0);
    const offset = londonOffsetMs(new Date(utcGuess));
    let utc = utcGuess - offset;
    const offsetAt = londonOffsetMs(new Date(utc));
    if (offsetAt !== offset) utc = utcGuess - offsetAt;
    return utc;
  }

  // The next Europe/London midnight after `now`. At exactly 00:00 the next
  // one is tomorrow, so a daily countdown rolls forward instead of sitting
  // at zero. Spring is 23 hours and autumn is 25 because the offset changes.
  function nextLondonMidnight(now) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) return NaN;
    const parts = londonParts(date);
    const nextDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day) + 86400000);
    return londonMidnightUtc(nextDay.getUTCFullYear(), nextDay.getUTCMonth() + 1, nextDay.getUTCDate());
  }

  function formatRemaining(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '0h 00m 00s';
    const total = Math.floor(ms / 1000);
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = (n) => (n < 10 ? '0' : '') + n;
    const clock = hours + 'h ' + pad(minutes) + 'm ' + pad(seconds) + 's';
    return days > 0 ? days + 'd ' + clock : clock;
  }

  function bannerColour(value, fallback) {
    const raw = String(value == null ? '' : value).trim();
    const match = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(raw);
    if (!match) return fallback;
    const hex = match[1];
    if (hex.length === 3) return '#' + hex.split('').map((ch) => ch + ch).join('');
    return '#' + hex;
  }

  // http(s), a site path, a query, or a hash. javascript: and protocol-relative
  // URLs are dropped so the bar cannot become a script.
  function bannerHref(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw || raw.length > 2000) return '';
    if (raw.charAt(0) === '/' && raw.charAt(1) !== '/' && raw.charAt(1) !== '\\') return raw;
    if (raw.charAt(0) === '#' || raw.charAt(0) === '?') return raw;
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
    } catch (err) { /* not a URL */ }
    return '';
  }

  function bannerPosition(change) {
    return change && change.position === 'bottom' ? 'bottom' : 'top';
  }

  function bannerSticky(change) {
    return !change || change.sticky !== false;
  }

  function bannerCountdownMode(change) {
    const mode = change && change.countdown;
    if (mode === 'midnight' || mode === 'fixed' || mode === 'none') return mode;
    return 'none';
  }

  function bannerCss(position, sticky) {
    const edge = position === 'bottom' ? 'bottom' : 'top';
    const flow = sticky ? 'fixed' : 'absolute';
    return '#pivit-banner{'
      + 'position:' + flow + ';' + edge + ':0;left:0;right:0;z-index:' + BANNER_Z + ';'
      + 'display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px;'
      + 'box-sizing:border-box;width:100%;max-width:100%;margin:0;'
      + 'padding:12px 16px;'
      + 'padding:12px max(16px, env(safe-area-inset-right)) 12px max(16px, env(safe-area-inset-left));'
      + 'min-height:' + BANNER_FALLBACK_HEIGHT + 'px;'
      + 'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;'
      + 'font-size:16px;font-weight:650;line-height:1.3;text-align:center;'
      + 'overflow-wrap:anywhere;'
      + '}'
      + '#pivit-banner a{color:inherit;text-decoration:underline;display:inline;}'
      + '@media (max-width:640px){#pivit-banner{'
      + 'font-size:14px;line-height:1.35;min-height:44px;'
      + 'padding:10px 12px;'
      + 'padding:10px max(12px, env(safe-area-inset-right)) 10px max(12px, env(safe-area-inset-left));'
      + '}}';
  }

  function clearElementChildren(el) {
    const kids = el && el.children;
    if (kids && typeof kids.splice === 'function') {
      kids.splice(0, kids.length);
      return;
    }
    if (el && typeof el.replaceChildren === 'function') {
      el.replaceChildren();
      return;
    }
    if (el) el.innerHTML = '';
  }

  function applyBannerPadding(doc, position, px) {
    const root = (doc && doc.documentElement) || (doc && doc.body);
    if (!root || !root.style) return;
    const size = (px > 0 ? px : BANNER_FALLBACK_HEIGHT) + 'px';
    if (position === 'bottom') {
      root.style.paddingBottom = size;
      root.style.paddingTop = '';
    } else {
      root.style.paddingTop = size;
      root.style.paddingBottom = '';
    }
  }

  function bannerHeight(el) {
    const measured = el && typeof el.offsetHeight === 'number' ? el.offsetHeight : 0;
    return measured > 0 ? measured : BANNER_FALLBACK_HEIGHT;
  }

  function bannerEndMs(change, now) {
    const mode = bannerCountdownMode(change);
    if (mode === 'midnight') return nextLondonMidnight(now);
    if (mode === 'fixed') {
      const end = Date.parse(change && change.end);
      return Number.isFinite(end) ? end : NaN;
    }
    return NaN;
  }

  function ensureBannerStyle(doc, position, sticky) {
    const css = bannerCss(position, sticky);
    let styleEl = doc.getElementById && doc.getElementById(BANNER_STYLE_ID);
    if (styleEl && styleEl.isConnected === false) styleEl = null;
    if (!styleEl) {
      styleEl = doc.createElement('style');
      if (styleEl.setAttribute) {
        styleEl.setAttribute('id', BANNER_STYLE_ID);
        styleEl.setAttribute('data-pivit-banner-css', '');
      } else {
        styleEl.id = BANNER_STYLE_ID;
      }
      (doc.head || doc.documentElement).appendChild(styleEl);
    }
    if (styleEl.textContent !== css) styleEl.textContent = css;
    return styleEl;
  }

  function clearBannerTimer(doc, clearTimer) {
    if (!doc || doc.__pivitBannerTimerId == null) return;
    const clear = clearTimer || (typeof clearInterval === 'function' ? clearInterval : function () {});
    try { clear(doc.__pivitBannerTimerId); } catch (err) { /* already cleared */ }
    doc.__pivitBannerTimerId = null;
  }

  function watchBannerBox(doc, el) {
    if (!el || el.__pivitBannerObserver) return;
    const View = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
    if (!View || typeof View.ResizeObserver !== 'function') return;
    try {
      const observer = new View.ResizeObserver(function () {
        applyBannerPadding(doc, el.__pivitBannerPosition || 'top', bannerHeight(el));
      });
      observer.observe(el);
      el.__pivitBannerObserver = observer;
    } catch (err) { /* measuring the bar is optional */ }
  }

  function paintBannerCountdown(el, change, now) {
    if (!el || !el.__pivitCount) return;
    const date = now instanceof Date ? now : new Date(now);
    const end = bannerEndMs(change, date);
    const label = formatRemaining(end - date.getTime());
    const text = typeof change.text === 'string' ? change.text.trim() : '';
    el.__pivitCount.textContent = (text ? ' ' : '') + label;
  }

  function armBannerCountdown(doc, el, change, opts) {
    const clearTimer = (opts && opts.clearInterval) || (typeof clearInterval === 'function' ? clearInterval : function () {});
    clearBannerTimer(doc, clearTimer);
    const mode = bannerCountdownMode(change);
    if (mode === 'none' || !el.__pivitCount) return;
    const setTimer = (opts && opts.setInterval) || (typeof setInterval === 'function' ? setInterval : null);
    if (!setTimer) return;
    const nowFn = typeof opts.now === 'function' ? opts.now : function () { return new Date(); };
    const id = setTimer(function () { paintBannerCountdown(el, change, nowFn()); }, 1000);
    if (id && typeof id.unref === 'function') id.unref();
    doc.__pivitBannerTimerId = id;
  }

  function applyBanner(doc, change, options) {
    if (!doc || !doc.createElement || !change || change.type !== 'banner') return null;
    const text = typeof change.text === 'string' ? change.text.trim() : '';
    const mode = bannerCountdownMode(change);
    if (!text && mode === 'none') return null;
    const opts = options || {};
    const position = bannerPosition(change);
    const sticky = bannerSticky(change);
    const background = bannerColour(change.background, '#131723');
    const color = bannerColour(change.color, '#ffffff');
    const href = bannerHref(change.href);
    ensureBannerStyle(doc, position, sticky);

    const parent = doc.body || doc.documentElement;
    let el = doc.getElementById && doc.getElementById(BANNER_ID);
    if (el && el.isConnected === false) el = null;
    if (!el) {
      el = doc.createElement('div');
      if (el.setAttribute) {
        el.setAttribute('id', BANNER_ID);
        el.setAttribute('data-pivit-banner', '');
        el.setAttribute('role', 'region');
      } else {
        el.id = BANNER_ID;
      }
      if (parent && parent.appendChild) parent.appendChild(el);
    }
    if (el.setAttribute) el.setAttribute('aria-label', text || 'Banner');
    if (!el.style) el.style = {};
    el.style.background = background;
    el.style.color = color;
    el.__pivitBannerPosition = position;

    const nowFn = typeof opts.now === 'function' ? opts.now : function () { return new Date(); };
    const now = nowFn();
    clearElementChildren(el);
    const host = href ? doc.createElement('a') : el;
    if (href) {
      if (host.setAttribute) host.setAttribute('href', href);
      host.appendChild && el.appendChild(host);
    }
    const textEl = doc.createElement('span');
    if (textEl.setAttribute) textEl.setAttribute('data-pivit-banner-text', '');
    textEl.textContent = text;
    host.appendChild(textEl);
    el.__pivitCount = null;
    if (mode !== 'none') {
      const countEl = doc.createElement('span');
      if (countEl.setAttribute) countEl.setAttribute('data-pivit-banner-count', '');
      host.appendChild(countEl);
      el.__pivitCount = countEl;
      paintBannerCountdown(el, change, now);
    }
    applyBannerPadding(doc, position, bannerHeight(el));
    watchBannerBox(doc, el);
    armBannerCountdown(doc, el, change, opts);
    return el;
  }

  const INSERT_ATTR = 'data-pivit-insert';

  function changeText(change) {
    return change && typeof change.value === 'string' ? change.value : '';
  }

  function keyIndex(key) {
    const raw = String(key == null ? '' : key);
    const cut = raw.lastIndexOf(':');
    return cut === -1 ? raw : raw.slice(cut + 1);
  }

  function keyPrefix(key) {
    const raw = String(key == null ? '' : key);
    const cut = raw.lastIndexOf(':');
    return cut === -1 ? '' : raw.slice(0, cut);
  }

  function nodeLive(node) {
    if (!node) return false;
    if (node.isConnected === false) return false;
    if (node.isConnected === true) return true;
    return !!(node.parentElement || node.parentNode);
  }

  function removeNode(node) {
    if (!node) return;
    try {
      if (typeof node.remove === 'function') node.remove();
      else if (node.parentNode && typeof node.parentNode.removeChild === 'function') node.parentNode.removeChild(node);
      else if (node.parentElement && typeof node.parentElement.removeChild === 'function') node.parentElement.removeChild(node);
    } catch (err) { /* already gone */ }
  }

  function removeNodes(nodes) {
    if (!nodes) return;
    for (let i = 0; i < nodes.length; i++) removeNode(nodes[i]);
  }

  function insertBook(doc) {
    if (!doc) return null;
    if (!doc.__pivitInserted || typeof doc.__pivitInserted.length !== 'number') {
      try { doc.__pivitInserted = []; }
      catch (err) { return null; }
    }
    return doc.__pivitInserted;
  }

  // One inserted block per anchor. The same change (same list slot, or the
  // same HTML applied again under a new prefix) replaces that block. A
  // different change on the same element is left alone. An anchor that has
  // left the page takes its block with it, so a later render does not stack
  // a second copy beside the first.
  function sameInsert(record, el, change, key) {
    if (!record || !change) return false;
    const selector = change.selector || '';
    const value = changeText(change);
    const sameAnchor = record.anchor === el;
    const dead = !nodeLive(record.anchor);
    const sameKey = record.key === key;
    const sameIndex = keyIndex(record.key) === keyIndex(key);
    const sameKind = record.type === change.type && (record.selector || '') === selector && sameIndex;
    const samePrefix = keyPrefix(record.key) === keyPrefix(key);
    const sameCopy = sameKind && record.value === value;
    if (sameAnchor && sameKey) return true;
    if (sameAnchor && sameKind && samePrefix) return true;
    if (sameAnchor && sameCopy) return true;
    if (dead && (sameKey || sameCopy || (sameKind && samePrefix))) return true;
    return false;
  }

  function isInsertContent(doc, el, change, key) {
    if (!el || !change) return false;
    const book = doc && doc.__pivitInserted;
    const sameSlot = (record) => record && (
      record.key === key
      || (record.type === change.type && (record.selector || '') === (change.selector || '') && keyIndex(record.key) === keyIndex(key))
    );
    if (book) {
      for (let i = 0; i < book.length; i++) {
        const record = book[i];
        if (!sameSlot(record) || !record.nodes) continue;
        for (let n = 0; n < record.nodes.length; n++) {
          const root = record.nodes[n];
          if (root === el) return true;
          if (root && typeof root.contains === 'function' && root.contains(el)) return true;
        }
      }
    }
    // The block carries the attribute even when a descendant is what matched.
    let cursor = el;
    while (cursor && cursor.nodeType === 1) {
      const tag = cursor.getAttribute && cursor.getAttribute(INSERT_ATTR);
      if (tag != null && tag === key) return true;
      cursor = cursor.parentElement;
    }
    return false;
  }

  function insertIsCurrent(doc, el, key, change) {
    const book = doc && doc.__pivitInserted;
    if (!book) return false;
    const value = changeText(change);
    for (let i = 0; i < book.length; i++) {
      const record = book[i];
      if (!record || record.anchor !== el || record.key !== key) continue;
      if (record.value !== value) return false;
      const nodes = record.nodes || [];
      if (!nodes.length) return value === '';
      for (let n = 0; n < nodes.length; n++) {
        if (!nodeLive(nodes[n])) return false;
      }
      return true;
    }
    return false;
  }

  function retireDeadInserts(doc, change, key) {
    const book = doc && doc.__pivitInserted;
    if (!book) return;
    for (let i = book.length - 1; i >= 0; i--) {
      const record = book[i];
      if (!record || nodeLive(record.anchor)) continue;
      if (!sameInsert(record, record.anchor, change, key)) continue;
      removeNodes(record.nodes);
      book.splice(i, 1);
    }
  }

  function walkElements(node, visit) {
    const kids = node && node.children;
    if (!kids) return;
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i];
      if (!child || child.nodeType !== 1) continue;
      visit(child);
      walkElements(child, visit);
    }
  }

  function clearInserted(doc) {
    if (!doc) return;
    const book = doc.__pivitInserted;
    if (book && typeof book.length === 'number') {
      const records = book.splice(0, book.length);
      for (let i = 0; i < records.length; i++) removeNodes(records[i] && records[i].nodes);
    }
    const roots = [];
    if (doc.documentElement) roots.push(doc.documentElement);
    else if (doc.body) roots.push(doc.body);
    const tagged = [];
    for (let r = 0; r < roots.length; r++) {
      const root = roots[r];
      if (root && root.getAttribute && root.getAttribute(INSERT_ATTR) != null) tagged.push(root);
      walkElements(root, (el) => {
        if (el.getAttribute && el.getAttribute(INSERT_ATTR) != null) tagged.push(el);
      });
    }
    for (let i = 0; i < tagged.length; i++) removeNode(tagged[i]);
  }

  const TEXT_SKIP_TAGS = { svg: 1, script: 1, style: 1, noscript: 1, path: 1 };

  function hasElementChild(el) {
    const nodes = el && el.childNodes;
    if (nodes && typeof nodes.length === 'number') {
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i] && nodes[i].nodeType === 1) return true;
      }
      return false;
    }
    return !!(el && el.children && el.children.length);
  }

  function collectTextNodes(el, out) {
    const nodes = el && el.childNodes;
    if (!nodes) return;
    for (let i = 0; i < nodes.length; i++) {
      const child = nodes[i];
      if (!child) continue;
      if (child.nodeType === 3) out.push(child);
      else if (child.nodeType === 1) {
        const tag = String(child.tagName || '').toLowerCase();
        if (TEXT_SKIP_TAGS[tag]) continue;
        collectTextNodes(child, out);
      }
    }
  }

  // The words a visitor reads. Icons and other elements are left out.
  function readElementText(el) {
    if (!el) return '';
    if (!hasElementChild(el)) return String(el.textContent == null ? '' : el.textContent);
    const nodes = [];
    collectTextNodes(el, nodes);
    const parts = [];
    for (let i = 0; i < nodes.length; i++) {
      const text = String(nodes[i].nodeValue == null ? '' : nodes[i].nodeValue).trim();
      if (text) parts.push(text);
    }
    return parts.join(' ');
  }

  // Replace the words and leave icons and other child elements in place.
  function writeElementText(el, value) {
    const next = value == null ? '' : String(value);
    if (!el) return;
    if (!hasElementChild(el)) {
      el.textContent = next;
      return;
    }
    const nodes = [];
    collectTextNodes(el, nodes);
    const meaningful = [];
    for (let i = 0; i < nodes.length; i++) {
      if (String(nodes[i].nodeValue || '').trim()) meaningful.push(nodes[i]);
    }
    if (!meaningful.length) {
      const owner = el.ownerDocument;
      if (owner && typeof owner.createTextNode === 'function' && typeof el.appendChild === 'function') {
        el.appendChild(owner.createTextNode(next));
        return;
      }
      // textContent would drop the child elements and their handlers.
      return;
    }
    meaningful[0].nodeValue = next;
    for (let i = 1; i < meaningful.length; i++) meaningful[i].nodeValue = '';
  }

  function inlineHidden(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hidden === true) return true;
    if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) return true;
    if (typeof el.getAttribute === 'function' && String(el.getAttribute('aria-hidden') || '').toLowerCase() === 'true') return true;
    const style = el.style;
    if (style) {
      const display = String(style.display || '').replace(/\s*!important\s*/i, '').trim().toLowerCase();
      const visibility = String(style.visibility || '').replace(/\s*!important\s*/i, '').trim().toLowerCase();
      if (display === 'none' || visibility === 'hidden' || visibility === 'collapse') return true;
    }
    return false;
  }

  function computedHidden(el) {
    let view = null;
    try {
      const owner = el.ownerDocument;
      view = owner && owner.defaultView;
    } catch (err) { view = null; }
    if ((!view || typeof view.getComputedStyle !== 'function') && typeof getComputedStyle === 'function') {
      try { view = { getComputedStyle: getComputedStyle }; } catch (err) { view = null; }
    }
    if (!view || typeof view.getComputedStyle !== 'function') return false;
    try {
      const cs = view.getComputedStyle(el);
      if (!cs) return false;
      const display = String(cs.display || '').toLowerCase();
      const visibility = String(cs.visibility || '').toLowerCase();
      if (display === 'none' || visibility === 'hidden' || visibility === 'collapse') return true;
    } catch (err) { return false; }
    return false;
  }

  // True when this element, or a parent, is not shown at this screen size.
  function isHiddenElement(el) {
    let node = el;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 12) {
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'HTML') break;
      if (inlineHidden(node) || computedHidden(node)) return true;
      node = node.parentElement;
      depth += 1;
    }
    return false;
  }

  function createApplier(doc, options) {
    const schedule = (options && options.schedule) || function (fn) {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fn);
      else setTimeout(fn, 50);
    };
    const Observer = (options && options.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    // The browser delivers mutation records as a microtask. The test double
    // delivers them inside the write. Only the browser has to keep the mute
    // until that microtask, or a node added in the same turn would be missed.
    const observerIsAsync = !(options && options.MutationObserver);
    const skip = (options && options.skip) || function () { return false; };
    const setTimer = (options && options.setTimeout) || (typeof setTimeout === 'function' ? setTimeout : function () { return null; });
    const clearTimerFn = (options && options.clearTimeout) || (typeof clearTimeout === 'function' ? clearTimeout : function () {});
    const watchLimitMs = options && Number.isFinite(options.watchLimitMs) ? options.watchLimitMs : WATCH_LIMIT_MS;
    const onMissed = options && options.onMissed;
    const seen = new Set();
    const watched = [];
    const retired = [];
    // Positional changes that have already matched. The original node is
    // remembered so a later sibling does not inherit the change, and so a
    // replacement of that node can be updated.
    const settled = [];
    const observerApplies = Object.create(null);
    const deliveryHooks = [];
    let observer = null;
    let pending = [];
    let scheduled = false;
    let applying = 0;
    let selfMute = 0;
    let observerDepth = 0;
    let domApplies = 0;
    let watchTimer = null;
    let watchGeneration = 0;

    function isSnippetChrome(node) {
      if (!node || node.nodeType !== 1) return false;
      const id = node.id || (node.getAttribute && node.getAttribute('id')) || '';
      if (String(id).indexOf('pivit-') === 0) return true;
      if (!node.getAttribute) return false;
      if (node.getAttribute('data-pivit-css') != null) return true;
      if (node.getAttribute('data-pivit-page-css') != null) return true;
      return false;
    }

    // structural: this write can add or remove element nodes. A synchronous
    // observer (the test double) runs inside fn and is ignored. A browser
    // observer runs as a microtask, so the mute is held until that turn.
    // A text write does not hold the mute, so a node added straight after
    // still receives the change.
    function runSelf(fn, structural) {
      selfMute += 1;
      let delivered = false;
      const mark = function () { delivered = true; };
      deliveryHooks.push(mark);
      try {
        return fn();
      } finally {
        const idx = deliveryHooks.indexOf(mark);
        if (idx !== -1) deliveryHooks.splice(idx, 1);
        if (delivered || !structural || !observerIsAsync) selfMute -= 1;
        else if (typeof queueMicrotask === 'function') queueMicrotask(function () { selfMute = Math.max(0, selfMute - 1); });
        else selfMute -= 1;
      }
    }

    function matchedNodes(selector) {
      try {
        const list = doc.querySelectorAll(selector);
        return list ? Array.prototype.slice.call(list) : [];
      } catch (err) {
        return [];
      }
    }

    function trackedLive(entry) {
      const nodes = entry && entry.nodes;
      if (!nodes || !nodes.length) return false;
      for (let i = 0; i < nodes.length; i++) {
        if (!nodeLive(nodes[i])) return false;
      }
      return true;
    }

    function takePositional(entry) {
      const nodes = matchedNodes(entry.change.selector);
      for (let i = 0; i < settled.length; i++) {
        if (settled[i].key === entry.key) {
          settled[i].nodes = nodes;
          settled[i].change = entry.change;
          return;
        }
      }
      settled.push({ change: entry.change, key: entry.key, nodes: nodes, passes: 1 });
    }

    function dropWatch(key) {
      for (let i = watched.length - 1; i >= 0; i--) {
        if (watched[i].key === key) watched.splice(i, 1);
      }
    }

    // The original node has gone. Apply to whatever matches now, unless this
    // view has already been replaced too many times. A route change resets
    // that budget. A node that is still connected is left alone.
    function reapplySettled(onRoute) {
      for (let i = settled.length - 1; i >= 0; i--) {
        const entry = settled[i];
        if (trackedLive(entry)) continue;
        if (!onRoute && entry.passes >= POSITIONAL_PASS_CAP) continue;
        const found = matchedNodes(entry.change.selector);
        if (!found.length) continue;
        applyDomQuery(entry.change, entry.key, true);
        entry.nodes = matchedNodes(entry.change.selector);
        entry.passes = onRoute ? 1 : entry.passes + 1;
      }
    }

    function inject(css, key) {
      if (!css) return;
      const id = cssDomId(key);
      if (doc.getElementById && doc.getElementById(id)) return;
      runSelf(function () {
        const styleEl = doc.createElement('style');
        styleEl.id = id;
        styleEl.setAttribute('data-pivit-css', '');
        styleEl.textContent = css;
        (doc.head || doc.documentElement).appendChild(styleEl);
      }, true);
    }

    // One style tag per page_css change. A later apply with the same key
    // updates that tag, or puts it back if an SPA render removed it. It does
    // not append a second tag.
    function injectPageCss(css, key) {
      const id = cssDomId(key);
      const existing = doc.getElementById && doc.getElementById(id);
      if (existing) {
        if (!css) {
          if (existing.remove) existing.remove();
        } else if (existing.textContent !== css) {
          existing.textContent = css;
        }
        return;
      }
      if (!css) return;
      runSelf(function () {
        const styleEl = doc.createElement('style');
        styleEl.id = id;
        styleEl.setAttribute('data-pivit-page-css', '');
        styleEl.textContent = css;
        (doc.head || doc.documentElement).appendChild(styleEl);
      }, true);
    }

    // Once per page view. The mark lives on the document, so a new applier
    // (the snippet starting again after an SPA re-render) and the mutation
    // observer cannot run the same change again. A new document is a new view.
    function pageJsStore() {
      if (!doc.__pivitPageJsRan || typeof doc.__pivitPageJsRan !== 'object') {
        doc.__pivitPageJsRan = Object.create(null);
      }
      return doc.__pivitPageJsRan;
    }

    function runPageJs(change, key) {
      let store;
      try {
        store = pageJsStore();
      } catch (err) {
        console.warn('[ab] page JS change failed:', err);
        return;
      }
      if (store[key]) return;
      store[key] = true;
      const source = typeof change.value === 'string' ? change.value : '';
      if (!source) return;
      try {
        const result = new Function('document', source)(doc);
        if (result && typeof result.then === 'function') {
          result.then(function () {}, function (err) {
            console.warn('[ab] page JS change failed:', err);
          });
        }
      } catch (err) {
        console.warn('[ab] page JS change failed:', err);
      }
    }

    function already(el, key) {
      const cur = el.getAttribute(MARK) || '';
      return cur.split(' ').indexOf(key) !== -1;
    }

    function mark(el, key) {
      if (!el || !el.setAttribute || already(el, key)) return;
      const cur = el.getAttribute(MARK) || '';
      el.setAttribute(MARK, cur ? cur + ' ' + key : key);
    }

    function markMatching(node, selector, key) {
      if (!node || node.nodeType !== 1) return;
      try {
        if (node.matches && node.matches(selector)) mark(node, key);
        if (node.querySelectorAll) node.querySelectorAll(selector).forEach((n) => mark(n, key));
      } catch (e) { /* selector can't be matched against the inserted fragment */ }
    }

    // `boundary` is the sibling that was next to `el` before the insert, so the
    // walk covers only the nodes just added and stops before pre-existing ones.
    function markInserted(el, which, selector, key, boundary) {
      let n = which === 'before' ? el.previousSibling : el.nextSibling;
      while (n && n !== boundary) {
        const step = which === 'before' ? n.previousSibling : n.nextSibling;
        if (n.nodeType === 1) markMatching(n, selector, key);
        n = step;
      }
    }

    function boundaryBeyond(el, which, dropping) {
      let n = which === 'before' ? el.previousSibling : el.nextSibling;
      while (n && dropping.indexOf(n) !== -1) {
        n = which === 'before' ? n.previousSibling : n.nextSibling;
      }
      return n;
    }

    function collectInserted(el, which, boundary) {
      const nodes = [];
      let n = which === 'before' ? el.previousSibling : el.nextSibling;
      while (n && n !== boundary) {
        const step = which === 'before' ? n.previousSibling : n.nextSibling;
        nodes.push(n);
        n = step;
      }
      return nodes;
    }

    // Replace the block this change already added, then insert once. The
    // boundary is the sibling that stays, so a neighbour inserted by another
    // change is not recorded as part of this one.
    function placeFresh(el, change, key, which) {
      const book = insertBook(doc);
      const dropping = [];
      if (book) {
        for (let i = 0; i < book.length; i++) {
          if (!sameInsert(book[i], el, change, key)) continue;
          const nodes = book[i].nodes || [];
          for (let n = 0; n < nodes.length; n++) {
            if (dropping.indexOf(nodes[n]) === -1) dropping.push(nodes[n]);
          }
        }
      }
      const boundary = boundaryBeyond(el, which, dropping);
      if (book) {
        for (let i = book.length - 1; i >= 0; i--) {
          if (!sameInsert(book[i], el, change, key)) continue;
          removeNodes(book[i].nodes);
          book.splice(i, 1);
        }
      }
      el.insertAdjacentHTML(which === 'before' ? 'beforebegin' : 'afterend', changeText(change));
      const nodes = collectInserted(el, which, boundary);
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node && node.nodeType === 1 && node.setAttribute && node.getAttribute(INSERT_ATTR) == null) {
          node.setAttribute(INSERT_ATTR, key);
        }
      }
      if (book) {
        book.push({
          key: key,
          type: change.type,
          selector: change.selector || '',
          value: changeText(change),
          anchor: el,
          nodes: nodes,
        });
      }
      markInserted(el, which, change.selector, key, boundary);
    }

    function applyToElement(el, change, key, track) {
      if (!el || el.nodeType !== 1) return;
      if (skip(el)) return;
      const inserting = change && (change.type === 'insert_before' || change.type === 'insert_after');
      if (inserting) {
        if (isInsertContent(doc, el, change, key)) return;
        retireDeadInserts(doc, change, key);
        // The anchor can still be marked after the block was removed, including
        // when two replays share a key. Missing or edited HTML is written again.
        if (track && already(el, key) && insertIsCurrent(doc, el, key, change)) return;
      } else if (track && already(el, key)) return;
      if (isSnippetChrome(el)) return;
      if (domApplies > 500) { disconnect(); return; }
      if (observerDepth > 0) {
        const seenApplies = (observerApplies[key] || 0) + 1;
        observerApplies[key] = seenApplies;
        if (seenApplies > OBSERVER_APPLY_CAP) {
          dropWatch(key);
          return;
        }
      }
      domApplies += 1;
      if (track) mark(el, key);
      const structural = change && (change.type === 'html' || change.type === 'replace' || change.type === 'remove' || change.type === 'duplicate' || change.type === 'insert_before' || change.type === 'insert_after' || change.type === 'js');
      runSelf(function () {
      applying += 1;
      try {
        switch (change.type) {
          case 'text':
            writeElementText(el, change.value);
            break;
          case 'html':
            el.innerHTML = change.value;
            break;
          case 'hide':
            el.style.display = 'none';
            break;
          case 'show':
            el.style.display = '';
            break;
          case 'style':
            applyStyleProperties(el, change.value);
            break;
          case 'attr':
            if (change.attr) el.setAttribute(change.attr, change.value);
            break;
          case 'js':
            try { new Function('el', change.value)(el); }
            catch (err) { console.warn('[ab] custom JS change failed:', err); }
            break;
          case 'remove':
            el.remove();
            break;
          case 'delete':
            // Hide, do not remove. See cssForChange. Positional selectors
            // reach here because a stylesheet would retarget. setProperty
            // with !important beats a site rule that shows the element.
            hideInline(el);
            break;
          case 'duplicate': {
            const clone = el.cloneNode(true);
            clone.removeAttribute('id');
            if (track) mark(clone, key);
            el.insertAdjacentElement('afterend', clone);
            break;
          }
          case 'insert_before':
            placeFresh(el, change, key, 'before');
            break;
          case 'insert_after':
            placeFresh(el, change, key, 'after');
            break;
          case 'replace': {
            const boundary = el.nextSibling;
            el.insertAdjacentHTML('afterend', change.value || '');
            markInserted(el, 'after', change.selector, key, boundary);
            el.remove();
            break;
          }
          default:
            console.warn('[ab] unknown change type:', change.type);
        }
      } finally {
        applying -= 1;
        if (applying === 0 && pending.length) scheduleFlush();
      }
      }, structural);
    }

    function applyDomQuery(change, key, track) {
      let list;
      try {
        list = doc.querySelectorAll(change.selector);
      } catch (err) {
        if (isPositionalSelector(change.selector)) throw err;
        console.warn('[ab] selector failed:', change.selector, err);
        return 0;
      }
      list.forEach((el) => applyToElement(el, change, key, track));
      return list.length;
    }

    function matchCount(selector) {
      try {
        const list = doc.querySelectorAll(selector);
        return list ? list.length : 0;
      } catch (err) {
        return 0;
      }
    }

    function processNode(node) {
      if (!node || node.nodeType !== 1 || node.isConnected === false) return;
      watched.forEach((w) => {
        try {
          if (node.matches && node.matches(w.change.selector)) applyToElement(node, w.change, w.key, true);
          if (node.querySelectorAll) node.querySelectorAll(w.change.selector).forEach((el) => applyToElement(el, w.change, w.key, true));
        } catch (err) {
          console.warn('[ab] selector failed:', w.change.selector, err);
        }
      });
    }

    function hasUnmatched() {
      for (let i = 0; i < watched.length; i++) {
        if (!watched[i].matched) return true;
      }
      return false;
    }

    function clearWatchTimer() {
      watchGeneration += 1;
      if (watchTimer == null) return;
      const id = watchTimer;
      watchTimer = null;
      try { clearTimerFn(id); } catch (err) { /* already cleared */ }
    }

    function disconnectObserver() {
      if (observer) observer.disconnect();
      observer = null;
    }

    // A positional change leaves the active watch after it matches, and is
    // remembered on settled. A node inserted in front does not take the
    // change while the original is still connected. Other selectors stay
    // watched, so a later render of the same element is updated once. The
    // mark stops the same node being written twice.
    function settleWatches() {
      for (let i = watched.length - 1; i >= 0; i--) {
        const entry = watched[i];
        if (entry.matched) continue;
        if (matchCount(entry.change.selector) > 0) {
          entry.matched = true;
          if (isPositionalSelector(entry.change.selector)) {
            takePositional(entry);
            watched.splice(i, 1);
          }
        }
      }
      if (!hasUnmatched()) clearWatchTimer();
      if (!watched.length && !settled.length) disconnectObserver();
    }

    function onWatchLimit() {
      const missed = [];
      for (let i = watched.length - 1; i >= 0; i--) {
        const entry = watched[i];
        if (entry.matched) continue;
        const found = matchCount(entry.change.selector);
        if (found > 0) {
          applyDomQuery(entry.change, entry.key, true);
          entry.matched = true;
          if (isPositionalSelector(entry.change.selector)) {
            takePositional(entry);
            watched.splice(i, 1);
          }
          continue;
        }
        missed.push(entry.change);
        retired.push(entry);
        watched.splice(i, 1);
      }
      if (!watched.length && !settled.length) disconnectObserver();
      missed.forEach((change) => {
        if (typeof onMissed !== 'function') return;
        try { onMissed(change); }
        catch (err) { console.warn('[ab] preview notice failed:', err); }
      });
    }

    function armWatchLimit() {
      if (watchTimer != null || !hasUnmatched()) return;
      const generation = watchGeneration;
      watchTimer = setTimer(() => {
        if (generation !== watchGeneration) return;
        watchTimer = null;
        onWatchLimit();
      }, watchLimitMs);
      if (watchTimer && typeof watchTimer.unref === 'function') {
        try { watchTimer.unref(); } catch (err) { /* browser timers have no unref */ }
      }
    }

    function flush() {
      const batch = pending.splice(0, 40);
      observerDepth += 1;
      try {
        batch.forEach(processNode);
      } finally {
        observerDepth -= 1;
      }
      reapplySettled(false);
      settleWatches();
      if (pending.length) scheduleFlush();
    }

    function scheduleFlush() {
      if (scheduled) return;
      scheduled = true;
      schedule(() => {
        scheduled = false;
        flush();
      });
    }

    function ensureObserver() {
      if (observer || !Observer) return;
      const target = doc.documentElement || doc;
      if (!target || !target.nodeType) return;
      observer = new Observer((records) => {
        if (selfMute > 0) {
          for (let h = 0; h < deliveryHooks.length; h++) deliveryHooks[h]();
          return;
        }
        records.forEach((record) => {
          const nodes = record.addedNodes || [];
          for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            if (node && node.nodeType === 1 && !isSnippetChrome(node)) pending.push(node);
          }
        });
        if (applying) return;
        if (pending.length) scheduleFlush();
      });
      observer.observe(target, { childList: true, subtree: true });
    }

    function hideInline(el) {
      if (!el || !el.style) return;
      if (typeof el.style.setProperty === 'function') el.style.setProperty('display', 'none', 'important');
      else el.style.display = 'none';
    }

    // Stable selectors are hidden by the stylesheet from cssForChange, which
    // is in place before the page is revealed and before a later node is
    // painted. The watch is only for a miss (the preview notice) and for a
    // route change that should try again. Positional selectors skip the
    // stylesheet and use hideInline when the element appears.
    function applyDelete(change, key) {
      if (!change.selector) {
        console.warn('[ab] delete change has no selector');
        return { checked: false, applied: false };
      }
      const css = cssForChange(change);
      if (css) inject(css, key);
      const positional = isPositionalSelector(change.selector);
      if (!css) {
        const found = applyDomQuery(change, key, true);
        const matched = found > 0;
        if (positional && matched) {
          takePositional({ change: change, key: key });
          ensureObserver();
        } else if (!positional || !matched) {
          watched.push({ change: change, key: key, matched: matched });
          ensureObserver();
          if (!matched) armWatchLimit();
        }
        return { checked: true, applied: matched };
      }
      const found = matchCount(change.selector);
      if (found === 0) {
        watched.push({ change: change, key: key, matched: false });
        ensureObserver();
        armWatchLimit();
      }
      return { checked: true, applied: found > 0 };
    }

    function applyOne(change, key) {
      if (!change) return { checked: false, applied: false };
      // Whole-page changes are not tied to an element, so they are not part
      // of the change-applied check and they are not replayed per node.
      if (change.type === 'page_css') {
        try { injectPageCss(typeof change.value === 'string' ? change.value : '', key); }
        catch (err) { console.warn('[ab] page CSS change failed:', err); }
        return { checked: false, applied: false };
      }
      if (change.type === 'page_js') {
        runPageJs(change, key);
        return { checked: false, applied: false };
      }
      if (change.type === 'banner') {
        try { runSelf(function () { applyBanner(doc, change, options); }, true); }
        catch (err) { console.warn('[ab] banner change failed:', err); }
        return { checked: false, applied: false };
      }
      if (seen.has(key)) {
        // The HTML may have been edited. Replace the block already on the
        // page. A second pass with the same HTML leaves that one block.
        if (change.type === 'insert_before' || change.type === 'insert_after') {
          applyDomQuery(change, key, true);
        }
        return { checked: false, applied: false };
      }
      seen.add(key);
      if (change.type === 'delete') return applyDelete(change, key);
      if (change.type === 'stylesheet') {
        // Free-form CSS, including the variant's custom CSS block. Injected
        // only because this variant is active — other variants never reach here.
        // No element lookup, so it is not part of the change-applied check.
        inject(change.value || '', key);
        return { checked: false, applied: false };
      }
      const css = cssForChange(change);
      if (css) {
        inject(css, key);
        return { checked: true, applied: matchCount(change.selector) > 0 };
      }
      if (!change.selector) {
        if (change.type && change.type !== 'stylesheet') console.warn('[ab] unknown change type:', change.type);
        return { checked: false, applied: false };
      }
      const track = shouldWatch(change);
      const found = applyDomQuery(change, key, track);
      if (track) {
        const positional = isPositionalSelector(change.selector);
        const matched = found > 0;
        // Remember a positional match. A later sibling does not take the
        // change while this node is still on the page. A replacement does.
        if (positional && matched) {
          takePositional({ change: change, key: key });
          ensureObserver();
        } else if (!positional || !matched) {
          watched.push({ change: change, key: key, matched: matched });
          ensureObserver();
          if (!matched) armWatchLimit();
        }
      }
      return { checked: true, applied: found > 0 };
    }

    function applyAll(changes, prefix) {
      const p = prefix || 'c';
      let checked = 0;
      let hit = 0;
      (changes || []).forEach((change, i) => {
        const result = applyOne(change, p + ':' + i);
        if (result && result.checked) {
          checked += 1;
          if (result.applied) hit += 1;
        }
      });
      return { checked, applied: hit, ok: checked > 0 ? hit === checked : null };
    }

    function rewatchUnmatched() {
      Object.keys(observerApplies).forEach((key) => { delete observerApplies[key]; });
      reapplySettled(true);
      if (!retired.length) {
        if (watched.length || settled.length) ensureObserver();
        return;
      }
      const again = retired.splice(0, retired.length);
      again.forEach((entry) => {
        const found = applyDomQuery(entry.change, entry.key, true);
        const positional = isPositionalSelector(entry.change.selector);
        if (found > 0 && positional) {
          takePositional(entry);
          return;
        }
        watched.push({ change: entry.change, key: entry.key, matched: found > 0 });
      });
      if (watched.length || settled.length) ensureObserver();
      clearWatchTimer();
      armWatchLimit();
    }

    function disconnect() {
      clearWatchTimer();
      watched.length = 0;
      retired.length = 0;
      settled.length = 0;
      disconnectObserver();
      clearBannerTimer(doc, options && options.clearInterval);
    }

    return { applyAll, applyOne, flush, disconnect, rewatchUnmatched };
  }

  return {
    cssEscape,
    isUnstableClass,
    isStateClass,
    isGeneratedClass,
    isPositionalSelector,
    isGeneratedId,
    selectorStability,
    steadierSelector,
    isHiddenElement,
    readElementText,
    writeElementText,
    applyStyleProperties,
    replaceHtmlWarning,
    accessibleNameWarning,
    accessibleNameWarningForHtml,
    REPLACE_HTML_WARNING,
    ACCESSIBLE_NAME_WARNING,
    uniqueSelector,
    stableSelector,
    generaliseSelector,
    cssForChange,
    textOnlyReplacement,
    changeFromHtmlEdit,
    previewMissMessage,
    WATCH_LIMIT_MS,
    POSITIONAL_PASS_CAP,
    OBSERVER_APPLY_CAP,
    createApplier,
    clearInserted,
    applyBanner,
    nextLondonMidnight,
    formatRemaining,
    bannerHref,
  };
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
