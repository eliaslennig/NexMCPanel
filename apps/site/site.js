// Copy-to-clipboard buttons + mobile nav
function initCopy() {
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.getAttribute('data-copy') || '';
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      const label = btn.querySelector('.copy-label');
      if (label) {
        const old = label.textContent;
        label.textContent = 'Copied!';
        btn.classList.add('done');
        setTimeout(() => { label.textContent = old; btn.classList.remove('done'); }, 1600);
      }
    });
  });
}

function initNav() {
  const burger = document.querySelector('.burger');
  const links = document.querySelector('.nav-links');
  if (!burger || !links) return;
  burger.addEventListener('click', () => links.classList.toggle('open'));
  links.querySelectorAll('a').forEach((a) =>
    a.addEventListener('click', () => links.classList.remove('open')));
}

document.addEventListener('DOMContentLoaded', () => { initCopy(); initNav(); });
