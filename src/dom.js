// 태그 만들기: el('button', { type: 'button', textContent: '확인' }, 자식들…)
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// 숫자 뒤의 '이에요/예요'. 2·4·5·9로 끝나면 받침이 없다
export const isNumber = (n) => ([2, 4, 5, 9].includes(n % 10) ? '예요' : '이에요');
