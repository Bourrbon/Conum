import { tr } from '../i18n.mjs';
import { icon } from 'icons';
import { project } from 'project';

export function setupDocumentMenu(showMenu, closeMenu, select, toast) {
  const trigger = document.querySelector('#document');
  const menu = document.querySelector('#doc-menu');
  const main = menu.querySelector('#doc-main');
  let topic, panel, timer, scrollAtOpen;
  const fits = () => menu.getBoundingClientRect().right + menu.offsetWidth + 10 <= innerWidth;

  function reset() {
    clearTimeout(timer);
    if (!topic) return;
    topic.setAttribute('aria-expanded', false);
    panel.hidden = true;
    main.hidden = false;
    topic = panel = null;
  }
  function back() {
    const parent = topic;
    reset();
    parent.focus();
  }
  function expand(button, focus) {
    reset();
    if (!focus) button.focus({ preventScroll: true });
    const id = button.getAttribute('aria-controls');
    if (!id) return;
    topic = button;
    panel = document.getElementById(id);
    topic.setAttribute('aria-expanded', true);
    panel.hidden = false;
    panel.scrollTop = 0;
    const rect = menu.getBoundingClientRect();
    const compact = !fits();
    panel.classList.toggle('compact', compact);
    main.hidden = compact;
    if (!compact) {
      scrollAtOpen = menu.scrollTop;
      panel.style.left = rect.right - 2 + 'px';
      panel.style.top = Math.max(10, Math.min(topic.getBoundingClientRect().top - 6,
        innerHeight - panel.offsetHeight - 10)) + 'px';
    }
    if (focus || compact) panel.querySelector('button[id]').focus();
  }

  menu.querySelector('#demo').onclick = () => select(project(true));
  for (const button of main.querySelectorAll('[aria-controls]')) {
    const group = document.createElement('div');
    group.id = button.getAttribute('aria-controls');
    group.hidden = true;
    group.className = 'popover submenu';
    group.setAttribute('role', 'menu');
    const label = button.lastChild.textContent;
    button.setAttribute('aria-label', label);
    group.setAttribute('aria-label', label);
    const previous = document.createElement('button');
    previous.className = 'back';
    previous.innerHTML = icon('left');
    previous.append(label);
    previous.setAttribute('aria-label', 'menu.back');
    previous.onclick = back;
    group.append(previous);
    menu.append(group);
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', false);
    button.onclick = () => expand(button, true);
  }

  for (const button of menu.querySelectorAll('button')) {
    button.setAttribute('role', 'menuitem');
    button.tabIndex = -1;
    if (button.parentElement !== main) continue;
    button.onpointerenter = e => {
      clearTimeout(timer);
      if (e.pointerType !== 'mouse' || button === topic || !fits()) return;
      // Allow diagonal movement across neighbouring topics into the open panel.
      timer = setTimeout(() => expand(button, false), topic ? 260 : 100);
    };
    button.onpointerleave = () => clearTimeout(timer);
  }
  // Scrolling a topic into view can dispatch its event after the click.
  menu.onscroll = () => {
    if (topic && !main.hidden && menu.scrollTop !== scrollAtOpen) reset();
  };
  const items = new Map();
  function translate() {
    for (const [item, title] of items) item.textContent = tr(title);
  }
  async function prepare() {
    if (items.size) return true;
    let examples;
    try { ({ examples } = await import('examples')); }
    catch { toast(tr('app.moduleError')); return false; }
    if (items.size) return true;
    for (const group of menu.querySelectorAll('.submenu')) {
      for (const { id, title, create } of examples[group.id]) {
        const item = document.createElement('button');
        item.id = id;
        item.tabIndex = -1;
        item.setAttribute('role', 'menuitem');
        item.onclick = () => select(create());
        group.append(item);
        items.set(item, title);
      }
    }
    translate();
    return true;
  }
  trigger.onclick = async e => {
    if (!await prepare()) return;
    showMenu(trigger, menu);
    if (menu.hidden) return;
    menu.scrollTop = 0;
    if (!e.detail) main.querySelector('button').focus();
  };
  trigger.onkeydown = async e => {
    if (e.key === 'Tab' && !menu.hidden) closeMenu();
    if (!['ArrowDown','ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    if (!await prepare()) return;
    if (menu.hidden) showMenu(trigger, menu);
    reset();
    (e.key === 'ArrowDown' ? main.firstElementChild : main.lastElementChild).focus();
  };
  menu.onkeydown = e => {
    clearTimeout(timer);
    const item = e.target;
    const level = item.parentElement;
    if (e.key === 'Tab') {
      closeMenu();
      trigger.focus();
      return;
    }
    if (topic && ['ArrowLeft','Escape'].includes(e.key)) {
      back();
    } else if (e.key === 'ArrowRight' && item.hasAttribute('aria-controls')) {
      expand(item, true);
    } else if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
      if (level === main) reset();
      const items = [...level.querySelectorAll('button')].filter(el => el.offsetHeight);
      const index = items.indexOf(item);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length-1 :
        (index + step + items.length) % items.length].focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return { reset, translate };
}
