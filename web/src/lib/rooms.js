// Room-name normalization for the UploadView autocomplete. The bug to
// avoid: "Hall 301" and "hall 301 " (typed fast, different case, trailing
// space) must resolve to one room, not two, once a match already exists
// in this batch.

export function normalizeRoomKey(name) {
  return name.trim().toLowerCase();
}

// Resolves user input against room names already used elsewhere in this
// batch. If the normalized input matches an existing room, snap to that
// room's original casing/spacing so duplicates never form. Otherwise just
// trim the input.
export function resolveRoomName(input, existingRooms) {
  const key = normalizeRoomKey(input);
  if (!key) return '';
  const match = existingRooms.find((r) => normalizeRoomKey(r) === key);
  return match ?? input.trim();
}
