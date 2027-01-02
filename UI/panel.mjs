import { tr } from '../i18n.mjs';
export function setupPanel() {
  const panel = document.querySelector('#panel');
  const handle = document.querySelector('#panel-resizer');
  const layout = panel.parentElement;
  const key = 'conum.panelWidth';
  const minWidth = 300, minPlot = 320;
  let maxWidth, preferred, drag;
  const clamp = width => Math.max(minWidth, Math.min(maxWidth, Math.round(width)));

  try {
    const saved = Number(localStorage.getItem(key));
    if (Number.isFinite(saved) && saved >= minWidth) preferred = saved;
  } catch { /* Local storage may be unavailable for file URLs. */ }

  // Keep the preferred width when the window temporarily gets narrower.
  function resize() {
    maxWidth = Math.max(minWidth, layout.clientWidth - minPlot);
    handle.setAttribute('aria-valuemax', maxWidth);
    if (preferred !== undefined) layout.style.setProperty('--panel', clamp(preferred) + 'px');
  }
  function setWidth(width) {
    preferred = clamp(width);
    layout.style.setProperty('--panel', preferred + 'px');
  }
  function save() {
    try {
      if (preferred === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, preferred);
    } catch { /* Keep the width for this session. */ }
  }
  handle.setAttribute('aria-valuemin', minWidth);
  function describeWidth() {
    if (!handle.offsetWidth) return;
    handle.setAttribute('aria-valuenow', panel.offsetWidth);
    handle.setAttribute('aria-valuetext', panel.offsetWidth + tr('panel.pixels'));
  }
  new ResizeObserver(describeWidth).observe(panel);
  window.addEventListener('resize', resize);
  resize();

  handle.onpointerdown = e => {
    if (e.button !== 0 || !e.isPrimary || drag) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, width: panel.offsetWidth };
    handle.classList.add('dragging');
  };
  handle.onpointermove = e => {
    if (drag?.id !== e.pointerId || !handle.offsetWidth) return;
    setWidth(drag.width + e.clientX - drag.x);
  };
  handle.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    handle.classList.remove('dragging');
    save();
  };
  handle.ondblclick = () => {
    preferred = undefined;
    layout.style.removeProperty('--panel');
    save();
  };
  handle.onkeydown = e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    switch (e.key) {
      case 'ArrowLeft': setWidth(panel.offsetWidth - 10); break;
      case 'ArrowRight': setWidth(panel.offsetWidth + 10); break;
      case 'Home': setWidth(minWidth); break;
      case 'End': setWidth(maxWidth); break;
      default: return;
    }
    e.preventDefault();
    save();
  };
  document.querySelector('#collapse').onclick = () => document.body.classList.add('collapsed');
  document.querySelector('#expand-panel').onclick = () => document.body.classList.remove('collapsed');
  return describeWidth;
}
