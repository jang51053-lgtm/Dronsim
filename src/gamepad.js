// 블루투스/USB 컨트롤러(Gamepad API): 켜고 끄기, 입력 읽기, 연결 점검 창.
// 페어링은 기기 설정에서 한다. 브라우저는 페어링 여부를 알 수 없고, 연결된 컨트롤러의
// 버튼을 한 번 눌러야 비로소 페이지에 알려 준다.
// 실제 드론 조종기와 같은 모드2 배치: 왼쪽 스틱 = 상승·하강/회전, 오른쪽 스틱 = 전후/좌우.

const PAD_KEY = 'dronsim.pad';
const DEADZONE = 0.18;           // 초등학생 손 기준으로 넉넉하게 (PRD 5장)
const FIRE_BUTTONS = [0, 5, 7];  // A/×, R1, R2
const CHECK_REACH = 0.7;         // 점검에서 "끝까지 밀었다"고 볼 정도
const DRIFT_SECONDS = 3;         // 스틱이 이만큼 꼼짝 않고 기울어 있으면 쏠림을 의심

// 데드존 바깥 구간을 0~1로 다시 펴서, 스틱을 살짝 넘겼을 때 값이 튀지 않게 한다
function applyDeadzone(value) {
  const v = value || 0;
  if (Math.abs(v) < DEADZONE) return 0;
  return Math.sign(v) * ((Math.abs(v) - DEADZONE) / (1 - DEADZONE));
}

const isPressed = (pad, i) => !!pad.buttons[i]?.pressed;

// "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e ...)" → 앞의 이름만
function padName(pad) {
  return pad.id.replace(/\s*\(.*$/, '').replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').trim() || '컨트롤러';
}

// onChange({ enabled, connected }): 모드나 연결 상태가 바뀔 때마다 불린다
export function createGamepadControl({ onChange, notify }) {
  const supported = typeof navigator.getGamepads === 'function';
  let enabled = true;
  try { enabled = localStorage.getItem(PAD_KEY) !== 'off'; } catch { /* 기본값 사용 */ }
  let padIndex = null;
  let connected = false;

  // 스틱 두 개가 있는 장치만 조종에 쓴다. 여러 대면 마지막으로 버튼을 누른 것이 조종한다.
  function currentPad() {
    if (!supported || !enabled) return null;
    const pads = [...navigator.getGamepads()].filter((p) => p && p.connected && p.axes.length >= 4);
    const active = pads.find((p) => p.index === padIndex);
    const pad = pads.find((p) => p !== active && p.buttons.some((b) => b.pressed)
      && !active?.buttons.some((b) => b.pressed)) || active || pads[0] || null;
    padIndex = pad ? pad.index : null;
    return pad;
  }

  function refresh() {
    const pad = currentPad();
    if (!!pad !== connected) {
      connected = !!pad;
      onChange({ enabled, connected });
      if (enabled && !dialog.open) {
        notify(connected ? `${padName(pad)} 연결됨` : '컨트롤러 연결이 끊어졌어요 · 화면 조종기로 조종하세요', connected);
      }
    }
    return pad;
  }

  function setEnabled(on) {
    enabled = on;
    try { localStorage.setItem(PAD_KEY, on ? 'on' : 'off'); } catch { /* 이번 접속에만 적용 */ }
    connected = !!currentPad();
    onChange({ enabled, connected });
  }

  // ---- 연결 점검 창 ----
  const dialog = document.getElementById('padDialog');
  const toggle = document.getElementById('padToggle');
  const statusEl = document.getElementById('padDialogStatus');
  const adviceEl = document.getElementById('padAdvice');
  const guideEl = document.getElementById('padGuide');
  const testEl = document.getElementById('padTest');
  const sticks = [...testEl.querySelectorAll('.pad-stick')].map((el, i) => ({
    dot: el.querySelector('.pad-dot'),
    axes: [i * 2, i * 2 + 1],
    marks: ['up', 'down', 'left', 'right'].map((d) => el.querySelector(`.pad-${d}`)),
  }));
  const fireChips = [...testEl.querySelectorAll('.pad-chip')];
  const fireLabel = document.getElementById('padFireLabel');
  let testedPad = null;
  let still = [];

  function resetTest() {
    testEl.querySelectorAll('.done').forEach((el) => el.classList.remove('done'));
    still = sticks.map(() => ({ x: 0, y: 0, since: performance.now() }));
  }

  function setStatus(kind, text) {
    if (statusEl.textContent === text) return; // 화면 읽기 프로그램이 같은 말을 반복하지 않게
    statusEl.dataset.kind = kind;
    statusEl.textContent = text;
  }

  function drawTest(pad) {
    let drift = null;
    sticks.forEach((stick, i) => {
      const x = pad.axes[stick.axes[0]] || 0;
      const y = pad.axes[stick.axes[1]] || 0;
      const scale = 1 / Math.max(1, Math.hypot(x, y));
      stick.dot.style.transform = `translate(${x * scale * 34}px, ${y * scale * 34}px)`;
      stick.dot.classList.toggle('live', Math.abs(x) >= DEADZONE || Math.abs(y) >= DEADZONE);
      [y < -CHECK_REACH, y > CHECK_REACH, x < -CHECK_REACH, x > CHECK_REACH].forEach((hit, d) => {
        if (hit) stick.marks[d].classList.add('done');
      });

      const s = still[i];
      if (Math.abs(x - s.x) > 0.04 || Math.abs(y - s.y) > 0.04) Object.assign(s, { x, y, since: performance.now() });
      const tilted = Math.abs(x) >= DEADZONE || Math.abs(y) >= DEADZONE;
      if (tilted && performance.now() - s.since > DRIFT_SECONDS * 1000) drift = i === 0 ? '왼쪽' : '오른쪽';
    });
    fireChips.forEach((chip, i) => {
      const down = isPressed(pad, FIRE_BUTTONS[i]);
      chip.classList.toggle('live', down);
      if (down) fireLabel.classList.add('done');
    });

    const marks = sticks.flatMap((s) => s.marks);
    const complete = marks.every((m) => m.classList.contains('done')) && fireLabel.classList.contains('done');
    setStatus(complete ? 'ok' : 'live', complete
      ? '점검 완료! 이제 컨트롤러로 비행할 수 있어요'
      : `${padName(pad)} 연결됨 · 스틱을 끝까지 돌리고 발사 버튼을 눌러 보세요`);

    let advice = '';
    if (drift) {
      advice = `${drift} 스틱이 계속 기울어 있어요. 손을 뗐는데도 이러면 드론이 저절로 움직이니 다른 컨트롤러로 바꿔 주세요.`;
    } else if (pad.mapping !== 'standard') {
      advice = '이 컨트롤러는 버튼 배치가 다를 수 있어요. 스틱을 밀었을 때 위 그림과 다르게 움직이면 다른 기종을 써 주세요.';
    }
    if (adviceEl.textContent !== advice) adviceEl.textContent = advice;
    adviceEl.hidden = !advice;
  }

  function drawDialog() {
    if (!dialog.open) return;
    requestAnimationFrame(drawDialog);
    const pad = refresh();
    toggle.setAttribute('aria-checked', String(enabled));
    guideEl.hidden = !supported || !enabled || !!pad;
    testEl.hidden = !pad;
    if (!pad) {
      testedPad = null;
      adviceEl.hidden = true;
      if (!supported) setStatus('off', '이 브라우저는 컨트롤러를 지원하지 않아요');
      else if (!enabled) setStatus('off', '컨트롤러 모드가 꺼져 있어요 · 화면 조종기로 조종합니다');
      else setStatus('wait', '컨트롤러를 찾는 중이에요');
      return;
    }
    if (testedPad !== pad.index) {
      testedPad = pad.index;
      resetTest();
    }
    drawTest(pad);
  }

  toggle.disabled = !supported;
  toggle.addEventListener('click', () => setEnabled(!enabled));
  document.getElementById('padDialogClose').addEventListener('click', () => dialog.close());
  window.addEventListener('gamepadconnected', refresh);
  window.addEventListener('gamepaddisconnected', refresh);
  onChange({ enabled, connected });

  return {
    isChecking: () => dialog.open,
    openCheck() {
      testedPad = null;
      dialog.showModal();
      drawDialog();
    },
    // 매 프레임 호출. 점검 중이거나 컨트롤러가 없으면 null
    poll() {
      const pad = refresh();
      if (!pad || dialog.open) return null;
      return {
        yawInput: applyDeadzone(pad.axes[0]),
        throttle: -applyDeadzone(pad.axes[1]),
        rollInput: applyDeadzone(pad.axes[2]),
        pitchInput: -applyDeadzone(pad.axes[3]),
        fire: FIRE_BUTTONS.some((i) => isPressed(pad, i)),
      };
    },
  };
}
