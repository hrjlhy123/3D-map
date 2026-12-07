const mobile = window.matchMedia('(max-width: 860px), (max-height: 520px)');
const dashboard = document.getElementById('dashboard');
const charts = document.querySelector('.panel_right_top');
const map = document.getElementById('map');
const toggle = document.getElementById('metricsToggle');
const backdrop = document.getElementById('drawerBackdrop');
const chat = document.getElementById('chat');
const chatButton = document.getElementById('chatBtn');
const frame = chat.querySelector('iframe');
const askBuilding = document.getElementById('askBuilding');
let previousFocus;
let pendingBuilding = null;

function setDrawer(open) {
  toggle.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('drawer-open', open);
  backdrop.hidden = !open;
  dashboard.inert = mobile.matches && !open;
  map.inert = open || chat.classList.contains('open');
  chat.inert = open || !chat.classList.contains('open');
}

function setLayout() {
  // Move the same Chart.js containers so resize and chat keep the current data.
  if (mobile.matches) dashboard.append(charts);
  else map.before(charts);
  dashboard.scrollTop = 0;
  setDrawer(false);
}

toggle.addEventListener('click', () => {
  setDrawer(backdrop.hidden);
  if (!backdrop.hidden) dashboard.scrollTop = 0;
});
backdrop.addEventListener('click', () => {
  setDrawer(false);
  toggle.focus();
});
mobile.addEventListener('change', setLayout);
setLayout();

function syncChatComposer() {
  if (!chat.classList.contains('open')) return;
  const composer = frame.contentWindow;
  if (pendingBuilding && composer?.insertBuildingAttachment) {
    composer.insertBuildingAttachment(pendingBuilding);
    pendingBuilding = null;
  }
  if (backdrop.hidden) composer?.focusComposer?.();
}

frame.addEventListener('load', syncChatComposer);
window.addEventListener('dashboard-attachment-result', () => {
  setDrawer(false);
  syncChatComposer();
});
window.addEventListener('chat-visibility', ({ detail: { open, trigger } }) => {
  if (open) previousFocus = trigger;
  document.body.classList.toggle('chat-open', open);
  chatButton.setAttribute('aria-expanded', String(open));
  chatButton.title = open ? 'Back to map' : 'Ask AI';
  chatButton.setAttribute('aria-label', chatButton.title);
  setDrawer(false);
  if (open) syncChatComposer();
  else {
    pendingBuilding = null;
    const target = previousFocus?.closest('[inert]') ? chatButton : previousFocus;
    (target?.isConnected && target !== document.body ? target : chatButton).focus();
  }
});

askBuilding.addEventListener('click', () => {
  if (!window.selectedBuilding) return;
  pendingBuilding = { ...window.selectedBuilding };
  if (chat.classList.contains('open')) syncChatComposer();
  else chatButton.click();
  previousFocus = askBuilding;
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!backdrop.hidden) backdrop.click();
  else if (chat.classList.contains('open')) chatButton.click();
  else if (!document.getElementById('buildingCard').hidden) {
    document.getElementById('clearBuilding').click();
  }
});
