export const themeLayers = ['sky', 'distance', 'ground', 'trees', 'decorations'];

function theme(id, name, palette, music) {
  const directory = `/assets/art/themes/${id}/`;
  return {
    id, name, palette, music,
    background: themeLayers.slice(0, 4).map((layer) => directory + layer + '.svg'),
    decoration: directory + 'decorations.svg'
  };
}

export const themes = {
  forest: theme('forest', '森林寻货场', {
    '--card': '#fff8e7', '--sign': '#f4db9f', '--wood': '#875830', '--wood-dark': '#4a301f',
    '--amber': '#f0ae54', '--gold': '#ffe076', '--green': '#365c39', '--landscape-base': '#839e5d'
  }, { bpm: 88, waveform: 'triangle', chords: [[60,64,67],[57,60,64],[53,57,60],[55,59,62]], melody: [72,76,79,76,74,72,69,72] }),
  anniversary: theme('anniversary', '周年庆', {
    '--card': '#fff4e8', '--sign': '#ffd9c4', '--wood': '#9a535e', '--wood-dark': '#63333f',
    '--amber': '#f1a08d', '--gold': '#ffdf9e', '--green': '#82475c', '--landscape-base': '#b08584'
  }, { bpm: 108, waveform: 'sine', chords: [[62,66,69],[59,62,66],[55,59,62],[57,61,64]], melody: [74,76,78,81,83,81,78,76] }),
  yearend: theme('yearend', '年末大促', {
    '--card': '#fff1da', '--sign': '#f9d49d', '--wood': '#97583d', '--wood-dark': '#542e23',
    '--amber': '#edaa64', '--gold': '#ffce73', '--green': '#734338', '--landscape-base': '#9f8055'
  }, { bpm: 98, waveform: 'triangle', chords: [[57,60,64],[53,57,60],[60,64,67],[55,59,62]], melody: [69,72,76,74,72,67,64,67] }),
  countdown: theme('countdown', '新年倒计时', {
    '--card': '#f9f0de', '--sign': '#e4d8c3', '--wood': '#65817f', '--wood-dark': '#36495a',
    '--amber': '#ecca84', '--gold': '#fff0a2', '--green': '#3d6870', '--landscape-base': '#6f8991'
  }, { bpm: 76, waveform: 'sine', chords: [[55,59,62],[52,55,59],[48,52,55],[50,54,57]], melody: [67,71,74,79,76,74,71,69] })
};

export function resolveTheme(config, search = globalThis.location?.search) {
  const key = new URLSearchParams(search).get('theme') ?? config?.theme ?? 'forest';
  return Object.hasOwn(themes, key) ? themes[key] : themes.forest;
}

export function themeArtwork(id) {
  return null;
}
