/* A sign-in page left open goes stale: Keycloak forgets the sign-in attempt behind it after its login timeout (the realm's
 * accessCodeLifespanLogin, 30 minutes), and the next submit only says "Your login attempt timed out" and asks again. So
 * a page with a sign-in form starts afresh, through the app (a new attempt, back where the person was going), shortly
 * before that: when the person comes back to it (the tab shown again, the window focused, the computer woken up) or,
 * while nothing has been typed, when the time comes. data-dd-fresh on <body>: where to start again; data-dd-fresh-after:
 * after how many seconds (theme.properties ddFreshAfterSeconds, a little under the login timeout). */
(function () {
  document.addEventListener('DOMContentLoaded', function () {
    var body = document.body, to = body.getAttribute('data-dd-fresh'), after = Number(body.getAttribute('data-dd-fresh-after')) * 1000;
    // only pages with a sign-in step (a form posting to Keycloak's login actions), and only when the app's address is known
    var forms = Array.prototype.slice.call(document.querySelectorAll('form[action*="/login-actions/"]'));
    if (!to || !/^https?:\/\//i.test(to) || !after || !forms.length) { return; }
    var opened = Date.now(), leaving = false;
    function stale() { return Date.now() - opened >= after; }
    function typed() {
      return Array.prototype.some.call(document.querySelectorAll('input[type=text], input[type=email], input[type=password], input:not([type])'),
        function (i) { return !!i.value && !i.readOnly; });
    }
    function restart() { if (!leaving) { leaving = true; window.location.replace(to); } }
    function check() { if (stale()) { restart(); } }
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { check(); } });
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', function (e) { if (e.persisted) { check(); } });     // back from the browser's cache
    document.addEventListener('pointerdown', check, true);
    document.addEventListener('keydown', check, true);
    // submitting a stale page: start afresh instead (what was typed would only be refused)
    forms.forEach(function (f) { f.addEventListener('submit', function (e) { if (stale()) { e.preventDefault(); restart(); } }, true); });
    // a page nobody is at: afresh when the time comes, unless something has been typed (the next touch does it then)
    (function tick() {
      setTimeout(function () { if (stale() && !typed()) { restart(); } else { tick(); } }, 30000);
    })();
  });
})();
