// Counts page views and a few clicks. No cookie, nothing stored in the browser.
// The privacy page (legal.nicoma.ag/tsheep) says what is kept: change both together.
function count(name, extra) {
  // Local files and automated browsers are not visits
  if (location.hostname !== 'tsheep.dev' || navigator.webdriver) return
  fetch('/visit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ site: 'tsheep.dev', name, path: location.pathname.slice(0, 200), ...extra }),
    credentials: 'omit',
    keepalive: true, // survives the navigation a click starts
  }).catch(() => {})
}

// Only the site a visitor came from, not the page
let referrer
try { referrer = new URL(document.referrer).origin } catch { /* none */ }
count('pageview', { referrer })

document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href]')
  if (e.target.closest('[data-answer]')) return count('ask-click', { label: e.target.closest('[data-answer]').dataset.answer })
  if (!link) return
  const file = link.href.match(/\/releases\/download\/.*-((?:mac|win)-\w+)\.(?:dmg|exe)$/)
  if (file) count('download-click', { label: file[1] })
  else if (link.hash === '#setup') count('setup-click')
  else if (link.hostname === 'github.com') count('github-click')
})
