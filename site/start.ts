import { startGame } from './startup'

const boot = document.getElementById('boot')
document.getElementById('boot-retry')?.addEventListener('click', () => location.reload())
// The map loads during module evaluation, before main can install its own
// graphics-phase status and retry timer. Keep that early phase recoverable.
const slow = setTimeout(() => boot?.classList.add('slow'), 30_000)
void startGame('gpu' in navigator, () => import('./main'), message => {
  boot?.classList.add('failed')
  const status = document.getElementById('boot-status')
  if (status) status.textContent = 'Unable to start'
  const detail = boot?.querySelector('.fail')
  if (detail) detail.textContent = message
}).finally(() => clearTimeout(slow))
