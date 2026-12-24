// 프로펠러 소리: 음원 파일 없이 브라우저가 직접 합성한다(WebAudio).
// 교실에서 여러 대가 함께 켜질 수 있어 작게 틀고, 끄기 설정을 기억한다.

const SOUND_KEY = 'dronsim.sound';
const VOLUME = 0.055;

export function isSoundOn() {
  try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; }
}

// 아이패드 사파리는 터치/클릭 처리 중에 만들어야 소리가 난다 — startGame에서 바로 부른다
export function createRotorSound() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  let on = isSoundOn();
  if (!AudioContextClass) return { update() {}, toggle: () => on };

  const ctx = new AudioContextClass();
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);

  // 모터 음: 살짝 어긋난 두 음이 겹치며 윙윙거린다
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 700;
  tone.connect(master);
  const motors = [1, 1.013, 2.02].map((ratio, i) => {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const gain = ctx.createGain();
    gain.gain.value = [0.5, 0.45, 0.18][i];
    osc.connect(gain).connect(tone);
    osc.start();
    return { osc, ratio };
  });

  // 바람 소리: 잡음을 중간 음역만 통과시킨다
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  noise.loop = true;
  const wind = ctx.createBiquadFilter();
  wind.type = 'bandpass';
  wind.frequency.value = 900;
  wind.Q.value = 0.7;
  const windGain = ctx.createGain();
  windGain.gain.value = 0.35;
  noise.connect(wind).connect(windGain).connect(master);
  noise.start();

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) ctx.suspend();
    else if (on) ctx.resume();
  });

  return {
    // rotorSpeed: 0~1, load: 상승·전진 등으로 모터에 걸리는 힘 0~1
    update(rotorSpeed, load) {
      const now = ctx.currentTime;
      const pitch = 70 + rotorSpeed * 75 + load * 28;
      for (const { osc, ratio } of motors) osc.frequency.setTargetAtTime(pitch * ratio, now, 0.08);
      tone.frequency.setTargetAtTime(500 + load * 500, now, 0.1);
      master.gain.setTargetAtTime(on ? VOLUME * rotorSpeed * (0.75 + load * 0.25) : 0, now, 0.08);
    },
    toggle() {
      on = !on;
      try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* 이번 접속에만 적용 */ }
      if (on) ctx.resume();
      return on;
    },
  };
}
