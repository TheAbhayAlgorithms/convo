export const USER_COLOR_PAIRS = [
  { bg: '#4F5BD5', name: '#9AA5FF' },
  { bg: '#0F766E', name: '#5EEAD4' },
  { bg: '#C2410C', name: '#FDBA74' },
  { bg: '#7E22CE', name: '#D8B4FE' },
  { bg: '#BE185D', name: '#F9A8D4' },
  { bg: '#1D4ED8', name: '#93C5FD' },
];

export function getUserColorPair(id) {
  const str = String(id || '').trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return USER_COLOR_PAIRS[hash % USER_COLOR_PAIRS.length];
}
