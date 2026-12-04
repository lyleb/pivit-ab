# Who's who in pivitlab

Three kinds of people use pivitlab. The badge next to the logo tells you which one you are. The same steps are on the Help page in the dashboard.

## Who's who

1. Look at the badge next to the pivitlab logo.
2. **Platform admin** can see every agency. The badge says Platform admin. This person has the Users screen and can open a read-only support view of another agency.
3. An **agency** is one company on pivitlab. People in it are an **Owner** or a **Member**. The badge says Owner or Member. An Owner can create, edit, delete, start, pause, conclude and archive tests, variants and goals, use the editor, change sites, switch Signals on or off, change Integrations for GA4 and dataLayer, clear or restore test traffic, and invite or change the team. A Member can read Experiments, Sites, Integrations, results including the funnel, Signals, the audit log and Help, and can preview variants. A Member cannot make those changes. The page says: You have view-only access. Ask an Owner to make changes. An Owner can also invite someone onto a site as Edit or View. That person is not an Owner or a Member. If they can edit a site, the badge says Edit. If they can only view, it says View.
4. A **Viewer** is a read-only login for results. The badge says Viewer. A Viewer sees only the tests an Owner has assigned to them. They sign in with a username and password, not an email.

New people are given access to a site from Team, as Edit or View. Existing agencies still have an Owner and Members.

The names stored in the database stay as they are (`accounts`, `clients`, session role `client`). On screen the names are Platform admin, Agency, Owner, Member and Viewer.

## Your first test

Experiments shows **Start here**, under the list, until every step is done. The card is a count, such as 2 of 5 done, and a thin bar. Only the next step is open, with a short line and one button. Finished steps are a ticked line. Later steps are the title only. The shared rules are written once. It ticks from what pivitlab has actually seen. When every step is done, the card goes and does not come back. A started test hides it as well. You can hide it before then. A Member sees the same progress, without a button they cannot use. The same path is linked from the create wizard.

1. **Add a site and install the snippet.** Open Sites and add the website. For the Fernhill shop that is `demo.pivitlab.com`. Copy the snippet and paste it before the closing body tag on every page you might test. The snippet includes the site key, so pivitlab can tell the visit is yours. On the site card, **Edit** changes the name and the website. **Remove** asks you to confirm. pivitlab will not remove a site while a test on it is running. Draft and paused tests on that site are archived, and their results stay.
2. **Check it's been seen.** Open the site in a browser. The checklist changes once a page on that domain loads the snippet. You can build a test before this ticks. You cannot start a test until it does.
3. **Create your first test.** Choose New experiment. That starts a blank test. Pick the site, name the test, and set the page. On the Fernhill shop the homepage is `https://demo.pivitlab.com/`. Save the draft. Visitors still see the normal page. To change a test you already saved, open it and choose Edit basics. The name, the page, the site and the match can all be changed. The test type stays as you first saved it.
4. **Change a headline.** On the variant, choose Make edits. Select the heading and choose **Edit text**. Type the new words. No HTML is needed. On the Fernhill shop the heading says “Goods from the hill, made to be used.” Edit text saves a normal text change. Preview shows that saved change, the same way it shows any other change. HTML, CSS and JavaScript stay on Edit element for when you need them. To take an element off the variant, select it and choose **Delete element**, then confirm. pivitlab hides it. Undo in the changes list puts it back during that editing session. Save to keep the deletion. Preview shows a saved deletion the same way it shows any other change.
5. **Set the goal to a click on a button.** A click goal counts when a visitor clicks an element. On the Fernhill shop the shop link is `a.button` (“Browse the shop”). On the Fernhill checkout at `https://site3-checkout.netlify.app/play`, Pay now is `#pay-now`. That button is only on the payment step, so it is not in the first HTML of the page. When you type a click selector, pivitlab checks it against that page. One match is fine. Several matches means a click on any of them counts. If it matches a heading or other text, pivitlab says to pick a button or a link. If it matches nothing and the selector looks sound, the element may appear later, as Pay now does. If it matches nothing and the selector follows a position on the page, pivitlab says it is probably wrong. You can still save the goal.
6. **Preview it.** Preview opens the page with a signed link. The snippet on that page applies the saved variant, including the text change, and does not count the visit. Desktop, tablet and mobile each load the page again, so JavaScript runs. `?pivit_qa=1` marks this browser as test traffic. It does not, by itself, show a draft. Use Preview for that. `?pivit_qa=0` makes this browser a normal visitor again.
7. **Start it.** When the snippet has been seen and the preview looks right, open the test and choose Start. Until then the test stays a draft.

### When a preview stays on the original page

If the preview cannot be applied, the page stays as it is and says why. The three usual reasons are:

- **Wrong site.** This page's snippet belongs to a different site from the test, so pivitlab shows the original page. Choose the site that owns this page, then preview again.
- **Domain not allowed.** This page's domain is not allowed for the test, so pivitlab shows the original page. Add the domain on the test, then preview again. www and the bare domain count as the same. A different host does not.
- **URL doesn't match.** This page does not match the test's URL rule, so pivitlab shows the original page. Open a page the test is set to run on, or change Match. The page address box says the same thing before you open preview.

The Fernhill single-page shop at `https://site2-spa.netlify.app/` draws its heading in the browser. A check of the first HTML can say the element isn't on the page yet. That is different from a selector that is probably wrong. You can still save. Preview loads the page the way a visitor does, and keeps looking for up to 10 seconds.

## The Users screen

This screen is for a Platform admin. Stop a support view first. Users is hidden while you are viewing another agency.

1. Open **Team**, then **Users**. Users is only for a Platform admin.
2. Search by name, email or username. Use Type, Status and Agency to narrow the list. Archived people stay hidden until you tick **Show archived**.
3. To stop someone signing in, choose **Suspend** and confirm. They are signed out of every agency straight away. They cannot sign in until you choose **Unsuspend**.
4. To hide someone from lists, choose **Archive** and confirm. They disappear from lists and dropdowns in every agency, including the user filter on the audit log. They can still sign in until you also suspend them. **Restore** puts them back on the lists.
5. **Delete** is rare. It appears only when the person is already suspended or archived. Type their email, or a Viewer's username, exactly. pivitlab then removes their name, email or username, password and sign-in links, and their place in every agency. This cannot be undone. The audit log stays. The person is shown as "Deleted user" and a short code, not their name.

You cannot suspend, archive or delete yourself. pivitlab also refuses if that would leave no Platform admin, or no Owner for an agency. The screen says why.

## Archive or delete an agency

Archive hides an agency. Delete removes it, and only after it is archived. A Member cannot do this.

1. A Platform admin opens **Users** and finds **Agencies**. An Owner opens **Team** and finds **This agency**.
2. **Archive** hides the agency from lists and from the support-view menu. Tests stop running on its sites. The snippet stays in place and returns nothing to run. Experiments stay in the state they were in. People can still sign in and read the results.
3. Tick **Show archived** to see archived agencies. **Restore** puts the agency back. Tests run again in the state they were left in.
4. **Delete** appears only for an archived agency. Type the agency name exactly. The page says how many sites and experiments will go, for example: This deletes 2 sites, 5 experiments and all their results. This can't be undone.
5. Deleting removes the sites, experiments, variants, revisions, results, members, invites and integration settings. People keep their pivitlab sign-in if they belong to another agency. If this was their only agency, they cannot sign in until someone invites them again.
6. If you are signed in to the agency you delete, pivitlab warns you, then signs you out.
7. The original agency cannot be archived or deleted. Existing snippets that were installed before site keys still depend on it.

## Agency invites

New people are given access to a site from Team, as Edit or View. Existing agencies still have an Owner and Members.

An outstanding invite code still opens the sign-up page and creates an agency. The code works once and lasts 14 days. A Platform admin lists invite codes on Users. Home does not list them.

A **colleague** joins an agency that already exists. An Owner does this from Team:

1. Open **Team** in the sidebar.
2. Under **Invite someone**, enter their work email, choose one or more sites, and choose Edit or View.
3. Choose **Email the invite**, or **Create a link** if you would rather copy it. The link is shown once.
4. They open the link and press **Join this agency**. You can open this link as often as you like. It’s used up once you join. The link lasts 7 days. pivitlab emails a 6-digit code to the invited address. The code lasts 15 minutes. The join finishes when they enter that code, including when they already use pivitlab.
5. Joining adds them to this agency. It does not create a new one. If they already use pivitlab, they are added to this agency. The code proves they can read that email. pivitlab does not sign them in from the link alone.
6. **Pending invites** lists the ones still open. **Resend** emails a new link and replaces the previous one. **Revoke** stops it.

You cannot invite an address that is suspended or deleted. If they are already in the agency, the page says so.

## The Team page and Viewers

1. Open **Team** in the sidebar. An Owner and a Member can open it. Stop a support view first.
2. The list is everyone in this agency: Owners, Members and Viewers. Archived people stay hidden until you tick **Show archived**.
3. A Member can read the list. Only an Owner can change it. The page says so.
4. To change an Owner or a Member, choose Owner or Member in the Role menu. It saves when you change it. The agency must keep at least one Owner, so the last Owner's role cannot be changed.
5. To take an Owner or a Member out of this agency, choose **Remove** and confirm. They lose access here. They are not deleted from pivitlab, and any other agency they belong to is left as it is. You cannot remove yourself, and you cannot remove the last Owner.
6. To add a Viewer, fill in display name, username and a password of at least 8 characters, then choose **Create viewer**. Copy the password then. It is shown once.
7. On a Viewer's row, **Edit** changes the name or username. **Reset password** sets a new one, signs them out, and shows the new password once.
8. **Suspend** signs that Viewer out straight away. They cannot sign in until you choose **Unsuspend**. **Archive** hides them from this agency's lists. They can still sign in until you suspend them. **Restore** puts them back. Tick **Show archived** to see them.
9. Assign a Viewer to a test from that test's Settings tab, under Viewer. Leave it empty to keep the test internal. They only see the tests you assign.
10. Home also has a **Viewers** button. An Owner can create a Viewer, rename one, reset a password, or delete the login there. Delete removes that login and unassigns their tests. The tests stay. That is not the same as Delete on the Users screen.

### Inviting someone to a site

An Owner does this from **Invite someone**, under the people list. Choose the sites and Edit or View, then **Email the invite** or **Create a link**. The Owner's row reads Owner, with no site chips. Each invited person shows the site name and an Edit or View chip. Changing the chip saves straight away. **Remove** on a site means they lose that site only.

Pending invites show the email, the sites and the chip, with **Resend** and **Revoke**.

If someone asked for access, their name and the website they typed appear above the list. **Approve** asks for a site and Edit or View, then emails the invite. **Decline** sends no email.

Someone with Edit can create and change tests on that site, and can start and pause them. Someone with View can read and preview. The page says: You have view-only access. Ask an Owner to make changes. Integrations, the audit log, Team and Users stay with the Owner. Signals can be read. The Signals switch stays with the Owner. With no site, Home says: You don't have a site yet. Ask the owner to give you access.

## How sign-in works

Platform admin, Owner and Member:

1. Open the sign-in page and enter the work email.
2. Choose **Email me a sign-in link**.
3. The email has a link and a 6-digit code. Each lasts 15 minutes and works once.
4. The link opens a page where you press **Sign in**. A mail tool that only opens the link does not use it up. You can type the code instead.
5. You land on the dashboard. The badge shows Platform admin, Owner or Member.

Someone with an outstanding invite code opens the sign-up page with that code, then uses the same email. That creates an agency. A colleague who was invited presses **Join this agency**, enters the 6-digit code emailed to them, and is signed in from that page.

An Owner or a Member stays signed in for 30 days of use, and never more than 90 days from sign-in. A Platform admin session lasts 12 hours and is not extended when they come back.

A Viewer:

1. Open the address the agency gave you, or choose **Viewer login** on the sign-in page. The address is `/login.html?role=client`.
2. Enter the username and password. There is no email sign-in for a Viewer.
3. You land on the results page. If you forget the password, ask the agency. An Owner resets it from Team.

When sign-in is closed:

1. **Suspend** stops sign-in at once, including a session that is already open.
2. **Archive** on its own does not stop sign-in.
3. A deleted person cannot sign in.
4. Asking for an email link still shows "If that address can be used, we've sent a link." Nothing is sent, and the page does not say why.
5. A Viewer whose password is right, but who is suspended or deleted, sees "That sign-in isn't available."

The password page at the unlisted address is only a fallback for the platform admin. Day to day, sign in by email. It is not linked from the sign-in page.

## The audit log

1. Open **Team**, then **Audit log**. An Owner and a Member can open it. A support view can open it too.
2. You see what happened in this agency, newest first. That includes sign-in, invites, sites, tests, and changes to people.
3. Choose a test, a user or an action, then **Apply filters**. **Clear** removes them. **Previous** and **Next** move through the list.
4. An Owner and a Member can open it. A Viewer cannot. A Platform admin sees their own agency, or the agency they are viewing. A support view is read-only, and starting or stopping it is written here.
5. Archived and deleted people drop out of the user filter, so old names do not pile up. The rows stay in the log.
6. After a delete, those rows name them as "Deleted user" and a short code, not their email or username.

Open **Account**, next to the badge by the pivitlab logo. **Sign out everywhere** ends your other sessions. This browser stays signed in. **Log out**, in the sidebar, ends this one. On a narrow screen, Help, Privacy, Terms and Log out sit at the bottom of the page, after the content.

## Single-page apps

A single-page app changes the address without loading the page again. The snippet notices history.pushState, history.replaceState, the back and forward buttons, and a hash change. An address that has not actually changed is ignored. Several changes within about a tenth of a second count as one, so pivitlab asks once for the address the visitor landed on.

On that change, pivitlab fetches the tests for the new address. A test that matches, and was not already applied on this page, is applied and its view is recorded once. A URL goal is checked again, and it still converts once for that visitor.

A test that was already applied stays applied until the next full load. Moving to another address does not remove it, and it is not applied a second time. Its page JavaScript does not run again. A full reload starts from the address in the browser.

To turn this off, add data-spa="off" to the snippet tag:

```html
<script src="https://pivitlab.com/snippet/ab.js"
        data-api="https://pivitlab.com"
        data-site="site_…"
        data-spa="off"></script>
```

Tests and URL goals are then evaluated only when the page fully loads. Send to GA4 still sends experience_impression again when the address changes, and still only once for the same address.

An address with ab_edit, or a preview token, is not tracked. It still opens that mode on a full load. A later address change does not count a view. If the site drops ab_edit and the token while it changes the address, the editor puts them back.

## Editing on a single-page app

The visual editor has a switch, and a line under it that says which mode is on.

**Browse** sends clicks to the site. Use it to move through a checkout. **Select** picks an element.

To change or remove a change that is already in the list, choose **Apply without reloading**. pivitlab runs the change list again on the screen you are on, so you stay on this step. **Reload the page** starts again at the first step. The editor says so before you reload.

**Steps note** is a short reminder on the variant, such as "Click Continue twice". It is shown in the editor and in previews. Save it with the other changes.

## Supported pages

pivitlab can change the words and buttons on a page you own. A saved change is still there after a reload. The snippet runs again and applies it once.

**Safe failure.** If pivitlab is slow, or cannot be reached, the page stays as it was. The page is never left blank for more than 3 seconds, and visitors can still click, type and buy. If the site has no cookie banner, pivitlab works as it does today. If someone refuses analytics cookies, pivitlab does not store a visitor id and does not send results. If they withdraw that permission during the visit, pivitlab stops storing and sending from that moment.

These pages work:

- **A normal page.** The content is already in the page when it loads. The Fernhill shop at `https://demo.pivitlab.com/` is one of these.
- **Content that appears a moment later.** pivitlab keeps looking, then applies the change when the element shows up.
- **A single-page app.** This includes moving to another address, and the back and forward buttons. The Fernhill single-page shop at `https://site2-spa.netlify.app/` is one of these. The change is applied on the new screen. An element that already has the change is not changed again.
- **A page that swaps an element for a fresh copy while it loads.** pivitlab applies the change to the new copy.

While you are choosing an element, pivitlab highlights every match and says how many will change, for example “This change affects 6 elements.” Choose **All similar** or **Just this one**. If you clicked the words or an icon inside a button, choose the level, or use **Select parent**. If more copies are hidden on this screen size, pivitlab says so, and you choose whether those copies change too. If the name it found looks unreliable, it says so in plain words and offers a steadier choice when it has one.

pivitlab cannot see or change these:

- **A shadow root.** That is a closed-off part of the page, and the snippet cannot look inside it.
- **An iframe.** That includes a payment form loaded from another site.
- **A picture drawn on a canvas,** rather than words and buttons in the page.
- **A checkout that belongs to someone else,** such as Hostinger's payment page. The change has to run on your own site.

## When a test starts

Each test has **Start the test when…**.

**The page loads** is the usual setting. pivitlab counts a visitor when the address matches. An older option, **Only run when this element is on the page**, can still wait about four seconds for an element. If that element is not there, the visitor is not counted. Tests that already use it keep that behaviour.

**This element appears** waits for a CSS selector for the whole visit. The visitor is counted, the variant is shown, and the view is sent only after that element is on the page. A visitor who never sees it is not counted. A checkout can use `#step-payment` so only people who reach payment are in the test. The four-second wait does not apply here.

A single-page app still checks the address. If the visitor moves to a page the test does not match before the element appears, they are not counted. If the address stays the same, as on a checkout that swaps the step in place, pivitlab keeps watching until they leave.

Preview shows the variant straight away, so you can look at it without waiting for the element. That visit is not counted. The editor is unchanged. A visit with `?pivit_qa=1` is still marked as test traffic, and only once the element has appeared.

**This element appears** uses that selector only. A selector saved earlier under **Only run when this element is on the page** is not used, and saving this start clears it. The older four-second rule still applies when the test starts as the page loads. A JavaScript condition, or `pivit.activate`, can still require that older element as well.

## JavaScript condition

**A JavaScript condition is true** waits until an expression you write is true. For example, `window.checkout && checkout.step === 3`.

pivitlab checks it when the page changes, and every half a second, for up to 10 minutes. The visitor is counted, the variant is shown, and the view is sent only after the expression is true. A visitor who never reaches it is not counted.

A condition that throws, or that cannot be read, does not break the page. After repeated errors, checking stops and one message is written to the browser console. The rest of the page still runs.

Only someone who can write page JavaScript can set or change a condition. A Viewer cannot. pivitlab checks this on the server when the test is saved.

Preview shows the variant straight away, so you can look at it without waiting for the condition. That visit is not counted. A visit with `?pivit_qa=1` is still marked as test traffic, and only once the condition is true.

The Fernhill Draw checkout at `https://site3-checkout.netlify.app/play` stays on `/play`. Step 3 is payment. That page does not put a checkout object on `window`. The condition that is true only on that step is:

```
document.getElementById('step-payment')
```

The section with that id is added only on the payment step. It is removed when the visitor moves on.

## When the page calls pivit.activate

**The page calls pivit.activate** waits until your site starts the test. Each test has a key. pivitlab shows it under **Start the test when…** in the create wizard and in Settings.

Put this where the visitor should join. It is safe to run before the snippet has loaded:

```
window.pivit = window.pivit || [];
window.pivit.push(['activate', 'YOUR_TEST_KEY']);
```

After the snippet has loaded, this does the same thing:

```
pivit.activate('YOUR_TEST_KEY');
```

Replace `YOUR_TEST_KEY` with the key shown for that test. A visitor who is never activated is not counted. Preview shows the variant straight away and does not wait for the call. That visit is not counted. A visit with `?pivit_qa=1` is still test traffic, and only on the view sent after the call. A demo test still ignores real visitors.

On the Fernhill checkout, call `pivit.activate` with that test's key when the visitor reaches payment (step 3). The same `document.getElementById('step-payment')` condition above starts a test without a call.

## When this element appears

A goal can be **When this element appears**. You give it a CSS selector, such as `#step-confirmation`.

Once a visitor is in the test, pivitlab watches the page. The first time that element is there, it counts one conversion for that visitor, then stops watching. A later visit does not count again. The address does not have to change. A checkout that stays on the same page and swaps in a confirmation step still converts.

Add it from the create wizard, from the experiment’s Goals tab, or in the editor with **When this appears** on the element you selected.

A preview, and the editor, do not count. A visit with `?pivit_qa=1` is still test traffic.

This is separate from **Start the test when… This element appears**. That setting decides when someone joins the test. This goal decides when they have converted.

## Custom event

A goal can be a **Custom event**. You give it an event name, such as `payment_complete`. Letters, digits, and `_` `-` `.` are allowed. The name `experience_impression` is kept for Send to GA4, so it cannot be a goal.

You can also say **Only when…** and add up to 3 conditions, such as `step_name` = `confirmation`. Every condition has to match. pivitlab compares them as text, so `4` matches the number 4. A key uses letters, digits, and `_` `-` `.`. A value can be up to 100 characters. Leave Only when empty to count every event with that name. A checkout that sends `checkout_step` on every step can require `step_name` = `confirmation`, so the basket step does not count.

Each visitor counts once for that goal. A preview, and the editor, do not count. A visit with `?pivit_qa=1` is still test traffic.

Add it from the create wizard or from the experiment’s Goals tab.

### From your page

Put this where the event happens. It is safe to run before the snippet has loaded. pivitlab keeps the calls and counts them once the snippet is ready:

```
window.pivit = window.pivit || [];
window.pivit.push(['track', 'payment_complete']);
```

After the snippet has loaded, this does the same thing:

```
pivit.track('payment_complete');
```

To send properties, add an object. The goal counts only when its conditions match:

```
window.pivit = window.pivit || [];
window.pivit.push(['track', 'checkout_step', { step_name: 'confirmation' }]);
```

```
pivit.track('checkout_step', { step_name: 'confirmation' });
```

If the page already uses `window.pivit` for something else, pivitlab leaves that object in place and adds `track`.

### From the data layer

This is off for each site until you switch it on. Open **Integrations** and switch on **Count dataLayer events** for that site. Home only shows whether it is on or off, with a link back to Integrations.

Each experiment has its own **Count dataLayer events** tickbox, in the create wizard and later in Settings. It starts ticked when the site has the switch on, including experiments you already saved, so they keep counting. Untick it to leave that test out. `pivit.track` still counts. If the site switch is off, the tickbox is greyed out and links to Integrations.

pivitlab then counts a push that looks like this, including one that is already on the page when the snippet loads:

```
window.dataLayer = window.dataLayer || [];
window.dataLayer.push({ event: 'payment_complete' });
```

The same conditions are read from that object:

```
window.dataLayer = window.dataLayer || [];
window.dataLayer.push({ event: 'checkout_step', step_name: 'confirmation' });
```

The push is left as it is, so Tag Manager still sees it. pivitlab does not count its own `experience_impression` event.

## Funnel steps

You can mark up to five goals as ordered steps. On the results page, each variant shows a funnel: how many visitors reached each step, that count as a share of the first counted step, and the drop-off between steps.

A visitor counts at a step only if they reached that step and every earlier counted step first, in order. The same time or later still counts. Each visitor counts once. An early hit that is out of order does not block a later hit of the same step that is in order.

A checkout can use custom events. The page can send `checkout_step` with `step_name` set to basket, details, payment and confirmation. Mark four custom goals, with **Only when…** `step_name` equal to those names, as steps 1 to 4. Element goals such as `#step-basket`, `#step-details`, `#step-payment` and `#step-confirmation` work the same way. The buttons on that page are `#continue-to-details`, `#continue-to-payment` and `#pay-now`.

If the test does not start on page load, visitors are not in a variant until it starts. A step with no variant data is shown as **No variant data**. It is left out of the order, and it is not a 100% drop-off. A test that starts when the page loads still requires every earlier step.

Visits with `?pivit_qa=1` stay out of the funnel unless you include test traffic. The test-traffic panel counts only test traffic, and opening it is not an early look.

## Send to GA4

Open **Integrations**. That page explains Send to GA4 once, links here for the steps, and lists each site. Each site has **Send to GA4** and a box for that site's GA4 measurement ID. The ID starts with G-. This is included on paid plans. pivitlab has no priced plans yet. Paid plan is the switch that lets an agency use Send to GA4. A Platform admin sets it on Experiments, on the Send to GA4 card. That card also says how many sites have Send to GA4 switched on. Experiments itself only shows a one-line status for the site, with a link to Integrations.

Each experiment has its own **Send to GA4** tickbox, in the create wizard and later in Settings. It starts ticked when the site has Send to GA4 on, so every experiment you already saved keeps sending. Untick it to leave that test out. If the site has Send to GA4 off, or the agency is not on a paid plan, the tickbox is greyed out and links to Integrations.

When Send to GA4 is switched on for the site and ticked for the experiment, the snippet sends that site's GA4 an event called `experience_impression`. The test name and id, and the variant name and id, are in the event. They are also joined in a parameter called `exp_variant_string`, which is the same shape VWO and Optimizely use. In GA4, register exp_variant_string as a custom dimension, then use it in a report or an exploration to compare variants.

pivitlab uses the gtag or dataLayer already on the page. It does not load Google Analytics, and it does not set Google cookies. If the page has neither, nothing is sent. If the page uses Google Tag Manager, pivitlab pushes one object onto dataLayer and does not also call gtag, so the visit is not counted twice. A page that uses gtag.js and not Tag Manager still receives the event through gtag. If Google Consent Mode is in use, the event is sent only when analytics storage is allowed. A preview, or a visit with ?pivit_qa=1, is not sent. Each test is sent once for a page view. A single-page app sends it again when the address changes, and not twice for the same address.

The downloadable container file adds a Data Layer Variable for each of those fields, at Version 2, a Custom Event trigger named experience_impression, and a GA4 Event tag named pivitlab - experience_impression. It does not add a Google tag. A gtag call would hide the fields from a Data Layer Variable, and sending both would count the visit twice.

### Set it up

#### GA4 through Tag Manager

1. Open Integrations. Enter the measurement ID for the site, the one that starts with G-, and choose Save. Switch on Send to GA4 once a Platform admin has marked the agency as paid.
2. On that site's row, choose Download Tag Manager container. How Send to GA4 works, above the list, explains the event.
3. In Tag Manager, open Admin, then Import container.
4. Choose the file, then choose the workspace you want to import into.
5. Choose Merge. Then choose Rename conflicting tags, triggers and variables. Do not choose Overwrite. Overwrite would replace the whole container.
6. Open the tag named pivitlab - experience_impression and check the measurement ID is this site's G- ID. If you had not saved an ID, the file uses a variable named pivitlab - GA4 measurement ID. Put the G- ID in that variable.
7. The file does not add a Google tag. Keep the Google tag the site already has.
8. Choose Preview. Open the site with Tag Assistant. Do not add ?pivit_qa=1 to the address.
9. On a page in a running test, experience_impression should appear. exp_variant_string, experiment_id, experiment_name, variant_id and variant_name should show values, not undefined.
10. Publish the workspace.

#### GA4 directly with gtag.js

If the site loads gtag.js and does not use Tag Manager, you do not add a tag. pivitlab calls gtag with experience_impression and the same fields. On Integrations, save the measurement ID and switch Send to GA4 on. Tick Send to GA4 on the experiment too.

#### In GA4, for both paths

1. In GA4, open Admin, then Custom definitions.
2. Create a custom dimension. The scope is Event. The event parameter name is exp_variant_string. Give it a name you will recognise, such as Experiment variant.
3. Open DebugView. You should see experience_impression, with exp_variant_string on it.
4. A new event can take up to 24 hours to show in reports. DebugView is sooner.
5. To compare variants, open Explore and start a free-form exploration. Add the dimension Experiment variant, then add the metrics you care about, such as users or conversions.

#### If it does not work

- The event is missing. The test may not be running, or the page address does not match the test's URL rule. Paid plan or Send to GA4 may be off, or the experiment's Send to GA4 tickbox may be unticked. Analytics consent may not be granted. A visit with ?pivit_qa=1 is not sent.
- The values are undefined. The Data Layer Variable names must match exactly: exp_variant_string, experiment_id, experiment_name, variant_id, variant_name.
- The visit is counted twice. Do not add both a gtag event and a Tag Manager tag for experience_impression. pivitlab sends only one of them.

## Signals

Signals counts visits, top pages and sources. It respects the site's cookie consent. It is a £10 a month bolt-on. pivitlab does not take payment for it from this screen.

An Owner switches it on for a site under Sites. Signals and Integrations are linked from there. The same switch is on the Signals page. A Member can open Signals and see whether it is on. A Member cannot switch it.

Choose Last 7 days or Last 30 days. The page shows the visits for that range, a day-by-day chart, the top pages and the top sources. Visits from today are included before the nightly roll-up. If Signals is off, the page says so. If it is on and nobody has visited yet, data appears once visits come in.

The snippet already on the site sends the visits. You do not add another tag. Switching it on in the dashboard is enough. From a machine that can reach the database, this does the same thing:

```
DATABASE_URL=postgres://… node scripts/signals-site.js --domain demo.pivitlab.com --on
```

`--off` switches that site off. `--sample-rate` sets how many visits are kept. The dashboard leaves the sample rate as it is.
