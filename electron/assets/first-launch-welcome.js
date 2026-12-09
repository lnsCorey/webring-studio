(function () {
  var btn = document.getElementById('continue-btn');
  var closeBtn = document.getElementById('close-btn');
  var done = false;

  function proceed() {
    if (done) return;
    done = true;
    document.body.classList.add('closing');
    setTimeout(function () {
      document.title = 'webring-welcome:continue';
      try {
        window.close();
      } catch (_e) {
        // Fallback handled by main process page-title-updated listener
      }
    }, 180);
  }

  if (btn) {
    btn.addEventListener('click', proceed);
    btn.focus();
  }
  if (closeBtn) {
    closeBtn.addEventListener('click', proceed);
  }
  window.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') proceed();
  });
})();
