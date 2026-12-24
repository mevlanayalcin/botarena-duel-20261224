// Small DOM helpers shared by every screen: element creation, select menus and number formatting.

/** Creates an element: h('div.card', { onclick }, child, ...). Strings become text nodes; null is skipped. */
export function h(tagAndClasses, props = {}, ...children) {
  const [tag, ...classes] = tagAndClasses.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'style' && typeof value === 'object') {
      for (const [prop, v] of Object.entries(value)) {
        if (prop.startsWith('--')) el.style.setProperty(prop, v);
        else el.style[prop] = v;
      }
    }
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key in el && key !== 'list' && key !== 'type') el[key] = value;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  appendAll(el, children);
  return el;
}

function appendAll(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** Replaces an element's children. */
export function mount(el, ...children) {
  el.replaceChildren();
  appendAll(el, children);
  return el;
}

/** A <select> of bots; `bots` is [[key, label]], `selected` a key. */
export function botSelect(bots, selected, onchange, label) {
  return h(
    'select.bot-select',
    { onchange: (e) => onchange(e.target.value), 'aria-label': label },
    bots.map(([key, text]) => h('option', { value: key, selected: key === selected }, text)),
  );
}

/** Signed number for score swings: +4, -2, 0. */
export function signed(n) {
  return n > 0 ? `+${n}` : String(n);
}

/** One decimal place, for averages. */
export function fixed1(n) {
  return (Math.round(n * 10) / 10).toFixed(1);
}

/** Saves text as a file through a local blob: URL (no network). */
export function downloadText(fileName, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
