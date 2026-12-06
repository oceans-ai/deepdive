/* Light or dark: the person's choice on this device, else the system's (as the app). Set before the page draws. */
(function () {
  var KEY = 'deepdive.mode', root = document.documentElement;
  function kept() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function dark() { var k = kept(); return k ? k === 'dark' : !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches); }
  function apply() {
    root.setAttribute('data-theme', dark() ? 'dark' : 'light');
    var b = document.getElementById('dd-mode');
    if (b) { var label = dark() ? b.dataset.toLight : b.dataset.toDark; b.setAttribute('aria-label', label); b.title = label; }
  }
  apply();
  document.addEventListener('DOMContentLoaded', function () {
    apply();
    var b = document.getElementById('dd-mode');
    if (b) {
      b.addEventListener('click', function () {
        try { localStorage.setItem(KEY, dark() ? 'light' : 'dark'); } catch (e) { }
        apply();
      });
    }
  });
})();
