// 태그 만들기: el('button', { type: 'button', textContent: '확인' }, 자식들…)
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
