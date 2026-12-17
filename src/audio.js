// Short original synth cues. Audio is presentation only and never participates in scoring.
const storageKey = 'knock-stock-muted';
const masterLevel = 0.29;
const cue = {
  // offset (s), length (s), waveform, start/end Hz, peak relative volume
  hit: [[0, .085, 'triangle', 370, 120, .38], [.014, .095, 'sine', 565, 270, .21]],
  dizzy: [[0, .09, 'triangle', 700, 1400, .11]],
  target: [[0, .105, 'sine', 659, 659, .36], [.062, .125, 'triangle', 880, 880, .26], [.125, .175, 'sine', 1319, 1319, .20]],
  empty: [[0, .15, 'sine', 290, 117, .37], [.018, .12, 'triangle', 158, 91, .17]],
  broken: [[0, .135, 'triangle', 184, 58, .40], [.012, .095, 'sawtooth', 115, 52, .12]],
  combo: [[0, .10, 'triangle', 523, 523, .27], [.05, .10, 'triangle', 659, 659, .27], [.10, .10, 'triangle', 784, 784, .23], [.15, .16, 'sine', 1047, 1047, .23]],
  settle: [[0, .18, 'sine', 440, 440, .26], [.08, .19, 'triangle', 554, 554, .20], [.16, .22, 'sine', 659, 659, .22], [.24, .24, 'sine', 880, 880, .17]]
};
let muted = false;
try { muted = globalThis.localStorage?.getItem(storageKey) === 'yes'; } catch { /* private/storage-disabled browser */ }

let ctx, master, resuming;
let live = 0;
let themeTrack, musicBus, musicTimer, beatIndex = 0, nextBeat = 0;
let pageVisible = true;
const musicVoices = new Set();
const musicLevel = .13;
const lastPlayed = new Map();
const minGap = { hit: .06, dizzy: .075, target: .08, empty: .08, broken: .09, combo: .14, settle: .22 };

function unlock() {
  if (muted) return Promise.resolve(false);
  try {
    if (!ctx || ctx.state === 'closed') {
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Context) return Promise.resolve(false);
      ctx = new Context();
      master = ctx.createGain();
      master.gain.value = masterLevel;
      master.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.gain.value = musicLevel;
      musicBus.connect(master);
      lastPlayed.clear();
    }
    if (ctx.state === 'running') {
      syncMusic();
      return Promise.resolve(true);
    }
    if (!resuming) resuming = Promise.resolve(ctx.resume()).then(
      () => { syncMusic(); return ctx.state === 'running'; },
      () => false
    ).finally(() => { resuming = undefined; });
    return resuming;
  } catch {
    return Promise.resolve(false);
  }
}

function voice(start, length, type, from, to, volume, music = false) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, start + length * .87);
  gain.gain.setValueAtTime(.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + .013);
  gain.gain.exponentialRampToValueAtTime(.0001, start + length);
  osc.connect(gain);
  gain.connect(music ? musicBus : master);
  if (music) musicVoices.add(osc);
  else live++;
  osc.onended = () => {
    if (music) musicVoices.delete(osc);
    else live--;
    osc.disconnect();
    gain.disconnect();
  };
  osc.start(start);
  osc.stop(start + length + .008);
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

function scheduleMusic() {
  const track = roundActive ? roundMusic : themeTrack;
  const beat = 60 / track.bpm;
  const now = ctx.currentTime;
  // Skip backlog after brief browser or audio-device stalls.
  if (nextBeat < now) nextBeat = now + .025;
  while (nextBeat < now + .12) {
    const bar = Math.floor(beatIndex / 4);
    if (beatIndex % 4 === 0) {
      for (const note of track.chords[bar % track.chords.length]) {
        const pitch = hz(note);
        voice(nextBeat, beat * 3.78, 'sine', pitch, pitch, .1, true);
      }
    }
    const offset = bar * 2 + beatIndex % 4;
    const pitch = hz(track.melody[offset % track.melody.length]);
    voice(nextBeat, beat * .57, track.waveform, pitch, pitch, .22, true);
    nextBeat += beat;
    beatIndex++;
  }
}

function stopMusic() {
  clearInterval(musicTimer);
  musicTimer = undefined;
  if (ctx?.state === 'closed') { musicVoices.clear(); return; }
  for (const oscillator of musicVoices) oscillator.stop(ctx.currentTime);
  musicVoices.clear();
}

const roundMusic = {
  bpm: 120, waveform: 'triangle',
  chords: [[57, 60, 64], [55, 59, 62], [53, 57, 60], [52, 55, 62]],
  melody: [76, 72, 69, 72, 74, 71, 67, 71, 72, 69, 65, 69, 74, 71, 67, 64]
};
let roundActive = false;
let musicElapsed = null;

function setRoundMusic(rate, elapsed) {
  const active = Number.isFinite(rate) && rate > 0;
  if (active === roundActive) return;
  stopMusic();
  roundActive = active;
  beatIndex = 0;
  musicElapsed = active && Number.isFinite(elapsed) ? Math.max(0, elapsed) / 1000 : null;
  syncMusic();
}

function syncMusic() {
  if (!(roundActive ? roundMusic : themeTrack) || muted || !pageVisible || ctx?.state !== 'running') {
    stopMusic();
    return;
  }
  if (musicTimer !== undefined) return;
  nextBeat = ctx.currentTime + .025;
  if (musicElapsed !== null) {
    const beat = 60 / roundMusic.bpm;
    beatIndex = Math.ceil(musicElapsed / beat);
    nextBeat += beatIndex * beat - musicElapsed;
    musicElapsed = null;
  }
  scheduleMusic();
  musicTimer = setInterval(scheduleMusic, 70);
  musicTimer?.unref?.();
}

function setMusic(nextTrack) {
  if (themeTrack === nextTrack) return;
  stopMusic();
  themeTrack = nextTrack;
  beatIndex = 0;
  syncMusic();
}

function setPageVisible(visible) {
  pageVisible = visible;
  syncMusic();
}

function play(kind) {
  if (muted || ctx?.state !== 'running' || !Object.hasOwn(cue, kind)) return;
  const now = ctx.currentTime;
  const voiceLimit = kind === 'combo' || kind === 'settle' ? 18 : 12;
  if (now - (lastPlayed.get(kind) ?? -Infinity) < minGap[kind] || live + cue[kind].length > voiceLimit) return;
  lastPlayed.set(kind, now);
  try {
    for (const [offset, ...note] of cue[kind]) voice(now + .005 + offset, ...note);
  } catch { /* context changed while tab/device was suspended */ }
}

function setMuted(value) {
  muted = Boolean(value);
  try { globalThis.localStorage?.setItem(storageKey, muted ? 'yes' : 'no'); } catch { /* keep the in-memory preference */ }
  if (master && ctx.state !== 'closed') master.gain.setTargetAtTime(muted ? 0 : masterLevel, ctx.currentTime, .009);
  if (muted) syncMusic();
  // Call this from the switch's click event when enabling sound; browsers may require a gesture.
  if (!muted) void unlock();
}

export const audio = {
  get muted() { return muted; },
  unlock,
  play,
  setMuted,
  setMusic,
  setRoundMusic,
  setPageVisible
};
