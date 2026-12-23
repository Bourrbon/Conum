export function setupReorder(rows, move, showMenu, closeMenu) {
  const scroll = rows.parentElement;
  const menu = document.querySelector('#move-menu');
  const up = menu.querySelector('#move-up'), down = menu.querySelector('#move-down');
  const index = el => Array.prototype.indexOf.call(rows.children, el);
  let drag, frame, marker, suppressClick;

  function shift(el, delta, focus) {
    closeMenu();
    const from = index(el), to = from + delta;
    if (from < 0 || !rows.children[to]) return;
    move(from, to);
    focus.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest' });
  }
  rows.addEventListener('keydown', e => {
    if (e.isComposing || drag || !e.altKey || !e.target.matches('.grip, .rhs input')) return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    shift(e.target.closest('.row'), e.key === 'ArrowUp' ? -1 : 1, e.target);
  });
  rows.addEventListener('click', e => {
    const handle = e.target.closest('.grip');
    if (!handle || (e.detail && suppressClick === handle)) return;
    const el = handle.closest('.row');
    up.disabled = !el.previousElementSibling;
    down.disabled = !el.nextElementSibling;
    up.onclick = () => shift(el, -1, handle);
    down.onclick = () => shift(el, 1, handle);
    showMenu(handle, menu);
    if (!menu.hidden && !e.detail) (up.disabled ? down : up).focus();
  });

  // Keep the DOM in sync with the worksheet during a drag. Only commit
  // once, on release, even if a slider is animating while the list scrolls.
  function target(y) {
    const from = index(drag.el);
    let to = from;
    for (let i = 0; i < rows.children.length; i++) {
      if (i === from) continue;
      const rect = rows.children[i].getBoundingClientRect();
      const middle = rect.top + rect.height / 2;
      if (i < from && y <= middle + 2) return i;
      if (i > from && y >= middle - 2) to = i;
    }
    return to;
  }
  function indicate() {
    const to = target(drag.y), from = index(drag.el);
    const next = to === from ? null : rows.children[to];
    if (next === marker) return;
    marker?.classList.remove('drop-before', 'drop-after');
    marker = next;
    marker?.classList.add(to < from ? 'drop-before' : 'drop-after');
  }
  function autoScroll() {
    if (!drag?.active || !drag.el.isConnected) return cancel();
    const { top, bottom } = scroll.getBoundingClientRect();
    const dy = Math.min(0, drag.y - top - 30) + Math.max(0, drag.y - bottom + 30);
    if (dy) {
      scroll.scrollTop += Math.max(-14, Math.min(14, dy / 3));
      indicate();
    }
    frame = requestAnimationFrame(autoScroll);
  }
  function cancel() {
    if (!drag) return;
    cancelAnimationFrame(frame);
    const { handle, id, el } = drag;
    drag = null;
    el.classList.remove('moving');
    marker?.classList.remove('drop-before', 'drop-after');
    marker = null;
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
  }
  rows.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.grip');
    if (!handle || drag || e.button !== 0 || !e.isPrimary) return;
    suppressClick = null;
    if (rows.children.length < 2) return;
    drag = { handle, el: handle.closest('.row'), id: e.pointerId, start: e.clientY };
    handle.setPointerCapture(e.pointerId);
  });
  rows.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    drag.y = e.clientY;
    if (!drag.active) {
      if (Math.abs(drag.y - drag.start) < 4) return;
      closeMenu();
      suppressClick = drag.handle;
      drag.active = true;
      drag.el.classList.add('moving');
      frame = requestAnimationFrame(autoScroll);
    }
    indicate();
  });
  rows.addEventListener('pointerup', e => {
    if (drag?.id !== e.pointerId) return;
    const from = index(drag.el), to = drag.active ? target(e.clientY) : from;
    cancel();
    if (from !== to) move(from, to);
  });
  for (const type of ['lostpointercapture', 'pointercancel'])
    rows.addEventListener(type, e => { if (drag?.id === e.pointerId) cancel(); });
  window.addEventListener('blur', cancel);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') cancel(); });
  return cancel;
}
