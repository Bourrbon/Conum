const paths = {
  dots: 'M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01',
  up: 'M12 20V4m-7 7 7-7 7 7',
  down: 'M12 4v16m-7-7 7 7 7-7',
  repeat: 'M20 5v6h-6M20 11a8 8 0 1 0-2 6',
  play: 'M6 4v16l13-8Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  'chevron-down': 'm6 9 6 6 6-6',
  undo: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 6 6v2',
  redo: 'm15 5 5 5-5 5m5-5H10a6 6 0 0 0-6 6v2',
  github: 'M12 .3a12 12 0 0 0-3.8 23.38c.6.11.82-.26.82-.58v-2.23c-3.34.73-4.04-1.42-4.04-1.42-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.73.08-.73 1.21.08 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5.99.11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.12-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.24 2.88.12 3.18.77.84 1.23 1.91 1.23 3.22 0 4.61-2.81 5.62-5.48 5.92.43.37.81 1.1.81 2.22v3.3c0 .32.22.7.83.58A12 12 0 0 0 12 .3Z',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9.1 9a3 3 0 0 1 5.9.5c0 2-3 2.4-3 4.1M12 17h.01',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-4',
  panel: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16',
  plus: 'M12 4v16M4 12h16',
  minus: 'M4 12h16',
  keyboard: 'M3.5 5h17A1.5 1.5 0 0 1 22 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 17.5v-11A1.5 1.5 0 0 1 3.5 5ZM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12.5h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M9 16h6',
  settings: 'M4 7h3m5 0h8M4 17h8m5 0h3M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  home: 'm3 10 9-7.5L21 10v9a2 2 0 0 1-2 2h-4.5v-7h-5v7H5a2 2 0 0 1-2-2Z',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  shrink: 'M4 9h5V4m6 0v5h5M9 20v-5H4m16 0h-5v5',
  wave: 'M2 14c4.5 0 4-8 8-8s3.5 12 7.3 12c2.6 0 3.3-5.2 4.7-7',
  vector: 'M5 19 19 5M8 5h11v11',
  matrix: 'M5 10 10 5H6m4 0v4M14 19l5-5h-4m4 0v4M5 15l4 4m0-4v4H5m14-9-4-4v4m0-4h4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  x: 'm6 6 12 12M6 18 18 6',
  edit: 'm15 5 4 4M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15Z',
  folder: 'M3 19V5a1 1 0 0 1 1-1h5l2 3h8a2 2 0 0 1 2 2v1M3 19l3-9h16l-3 9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 18l5-5 3 3 3.5-4 5.5 6M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
  file: 'M6 2h8l5 5v14H5V2ZM14 2v6h5M9 12h6m-6 4h6',
  backspace: 'M9 5h12v14H9l-7-7Zm3 4 6 6m-6 0 6-6',
  left: 'M20 12H4m7-7-7 7 7 7',
  right: 'M4 12h16m-7-7 7 7-7 7',
  enter: 'M20 5v9H4m6-6-6 6 6 6',
  check: 'm5 12 4 4 10-10',
};

export function icon(name) {
  return '<svg aria-hidden="true" class="icon ' + name + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[name] + '"/></svg>';
}

export function hydrateIcons(root) {
  root.querySelectorAll('[data-icon]').forEach(node => {
    node.outerHTML = icon(node.dataset.icon);
  });
  root.querySelectorAll('button[title]:not([aria-label])').forEach(button => button.setAttribute('aria-label', button.title));
}
