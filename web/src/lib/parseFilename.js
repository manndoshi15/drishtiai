// Heuristics for auto-suggesting a room name and camera label from an
// uploaded filename. Always overridable by the user (SPEC step 2), this
// only sets the initial value.

export function suggestRoomName(filename) {
  const base = filename.replace(/\.[^/.]+$/, '');

  const hallMatch = base.match(/hall[\s_-]?(\d+)/i);
  if (hallMatch) return `Hall ${hallMatch[1]}`;

  const roomMatch = base.match(/room[\s_-]?([a-z0-9]+)/i);
  if (roomMatch) return `Room ${roomMatch[1].toUpperCase()}`;

  // Fallback: title-case the filename stem, minus obvious building/camera
  // noise words, so at least something legible lands in the field.
  const words = base
    .replace(/[_-]+/g, ' ')
    .split(' ')
    .filter(Boolean);
  if (!words.length) return 'Untitled room';
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

const CAMERA_KEYWORDS = [
  'front',
  'rear',
  'back',
  'side',
  'left',
  'right',
  'center',
  'centre',
  'wide',
  'main',
  'entrance',
];

export function suggestCameraLabel(filename, existingCountForRoom) {
  const base = filename.toLowerCase();
  const found = CAMERA_KEYWORDS.find((k) => base.includes(k));
  if (found) return found[0].toUpperCase() + found.slice(1);
  return `Camera ${existingCountForRoom + 1}`;
}
