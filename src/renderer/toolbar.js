'use strict';

const $ = (id) => document.getElementById(id);

function renderNav(state) {
  if (!state) return;
  $('back').disabled = !state.canGoBack;
  $('forward').disabled = !state.canGoForward;
  $('spinner').classList.toggle('on', Boolean(state.loading));
  try {
    const url = new URL(state.url);
    $('urlText').textContent = url.protocol === 'file:'
      ? "Offline — can't reach Muse"
      : url.hostname + (url.pathname === '/' ? '' : url.pathname);
  } catch {
    $('urlText').textContent = state.url || 'muse.ai';
  }
  $('panelBtn').classList.toggle('primary', Boolean(state.panelOpen));
}

function renderMicDot(permissions) {
  const dot = $('micDot');
  dot.className = 'mic-dot';
  if (permissions?.microphone === 'allow') dot.classList.add('allow');
  if (permissions?.microphone === 'deny') dot.classList.add('deny');
  $('micBtn').title = `Microphone permission: ${permissions?.microphone || 'ask'} — click for test & recorder`;
}

$('back').addEventListener('click', () => window.desktop.nav.back());
$('forward').addEventListener('click', () => window.desktop.nav.forward());
$('reload').addEventListener('click', () => window.desktop.nav.reload());
$('home').addEventListener('click', () => window.desktop.nav.home());
$('urlPill').addEventListener('click', () => window.desktop.nav.copyUrl());
$('micBtn').addEventListener('click', () => window.desktop.panel.open('mic'));
$('panelBtn').addEventListener('click', () => window.desktop.panel.toggle());

window.desktop.nav.onState(renderNav);
window.desktop.permissions.onChanged(renderMicDot);
window.desktop.nav.state().then(renderNav).catch(() => {});
window.desktop.permissions.get().then(({ values }) => renderMicDot(values)).catch(() => {});
