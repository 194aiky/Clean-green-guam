/**
 * Site-wide behavior. Everything here is progressive enhancement: the site works without it.
 *  - Closes the mobile menu after a link is chosen or Escape is pressed.
 *  - Locks background scroll while the mobile menu is open.
 */
(() => {
  const toggle = document.getElementById('nav-toggle');
  if (!toggle) return;

  const sync = () => document.documentElement.style.setProperty('overflow', toggle.checked ? 'hidden' : '');
  toggle.addEventListener('change', sync);

  document.querySelectorAll('.nav a').forEach((a) =>
    a.addEventListener('click', () => {
      toggle.checked = false;
      sync();
    })
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && toggle.checked) {
      toggle.checked = false;
      sync();
      toggle.focus();
    }
  });

  // If the viewport grows past the mobile breakpoint, release the scroll lock.
  window.matchMedia('(min-width: 70rem)').addEventListener('change', (m) => {
    if (m.matches) {
      toggle.checked = false;
      sync();
    }
  });
})();
