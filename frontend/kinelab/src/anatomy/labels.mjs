const MAX_LABELS = 16;
const MAX_LABEL_LENGTH = 120;

/** Replace the reference text in a dedicated, passive label container. */
export function renderReferenceLabels(host, labels) {
  const texts = [];
  if (Array.isArray(labels)) {
    for (let i = 0; i < labels.length && texts.length < MAX_LABELS; i++) {
      const text = Object.getOwnPropertyDescriptor(labels, i)?.value;
      if (typeof text === 'string' && text.length <= MAX_LABEL_LENGTH && text.trim()) texts.push(text);
    }
  }
  const unchanged = host.childNodes.length === texts.length && texts.every((text, i) => {
    const label = host.children[i];
    return label?.localName === 'span' && !label.hasAttributes() &&
      label.childElementCount === 0 && label.textContent === text;
  });
  if (!unchanged) {
    host.replaceChildren(...texts.map(text => {
      const label = host.ownerDocument.createElement('span');
      label.textContent = text;
      return label;
    }));
  }
  return texts.length;
}
