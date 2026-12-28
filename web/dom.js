// Small DOM helpers. el("li", { class: "x" }, "text", childNode)
const fill = (node, attrs, children) => {
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== false && value !== null && value !== undefined) node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children);
  return node;
};

export const $ = (id) => document.getElementById(id);
export const el = (tag, attrs = {}, ...children) => fill(document.createElement(tag), attrs, children);
export const svg = (tag, attrs = {}, ...children) =>
  fill(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, children);

// The colours of the stylesheet, as they are right now, for drawing on a canvas.
export const inks = (...names) => {
  const probe = document.body.appendChild(el("i", { hidden: true }));
  const found = names.map((name) => {
    probe.style.color = `var(--${name})`;
    return getComputedStyle(probe).color;
  });
  probe.remove();
  return found;
};

// A canvas ready to draw on in CSS pixels, sharp on any screen.
export const sharpen = (canvas, width, height) => {
  const ratio = Math.max(window.devicePixelRatio || 1, 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext("2d");
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return context;
};
