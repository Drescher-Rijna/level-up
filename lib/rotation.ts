// Client-side mirror of the rolling rotation in supabase/skate-rotation.sql.
// The database decides which tricks are next and validates every session; this
// module previews the next session and groups its tricks into supersets.

export const MAX_FOCUS_TRICKS_PER_SESSION = 6;
export const MAX_TRICKS_PER_SUPERSET = 3;
export const SETS_PER_FOCUS_TRICK = 3;

export type RotationPointer = { position: number; id: string } | null;

export type RotationItem = { id: string; position: number };

// Postgres compares the (position, uuid) tuple; lowercase uuid strings sort the same way.
function isAfter(item: RotationItem, pointer: RotationPointer) {
  if (!pointer) return true;
  return item.position > pointer.position
    || (item.position === pointer.position && item.id > pointer.id);
}

function byPosition(first: RotationItem, second: RotationItem) {
  return first.position - second.position || (first.id < second.id ? -1 : first.id > second.id ? 1 : 0);
}

/** All items in rotation order, starting with the first one after the pointer. */
export function rotationQueue<T extends RotationItem>(items: T[], pointer: RotationPointer): T[] {
  const sorted = [...items].sort(byPosition);
  return [
    ...sorted.filter((item) => isAfter(item, pointer)),
    ...sorted.filter((item) => !isAfter(item, pointer)),
  ];
}

/**
 * Which of the three sets each variant of a focus trick owns. One variant gets all three;
 * two sides alternate A-B-A, and the leading side switches every time the trick is practised.
 */
export function variantSetNumbers(variantCount: number, timesPracticed: number): number[][] {
  return Array.from({ length: variantCount }, (_, variantIndex) =>
    Array.from({ length: SETS_PER_FOCUS_TRICK }, (_, setIndex) => setIndex + 1)
      .filter((setNumber) => ((setNumber - 1) + timesPracticed) % variantCount === variantIndex),
  );
}

function supersetSizes(count: number): number[] {
  if (count <= MAX_TRICKS_PER_SUPERSET) return count > 0 ? [count] : [];
  return [Math.ceil(count / 2), Math.floor(count / 2)];
}

function combinations(count: number, size: number): number[][] {
  if (size === 0) return [[]];
  const result: number[][] = [];
  const walk = (start: number, picked: number[]) => {
    if (picked.length === size) {
      result.push(picked);
      return;
    }
    for (let index = start; index < count; index += 1) walk(index + 1, [...picked, index]);
  };
  walk(0, []);
  return result;
}

/**
 * Splits the session's tricks (already chosen by the rotation) into at most two supersets
 * of at most three, maximising the number of different families in each superset.
 * Ties keep rotation order, and no trick is ever added, dropped or swapped out.
 */
export function arrangeSupersets<T>(items: T[], familyOf: (item: T) => string): T[][] {
  const sizes = supersetSizes(items.length);
  if (sizes.length < 2) return sizes.length ? [items] : [];

  const distinct = (group: T[]) => new Set(group.map(familyOf)).size;
  let best: { groups: T[][]; total: number; weakest: number } | null = null;
  for (const picked of combinations(items.length, sizes[0])) {
    const first = picked.map((index) => items[index]);
    const second = items.filter((_, index) => !picked.includes(index));
    const total = distinct(first) + distinct(second);
    const weakest = Math.min(distinct(first), distinct(second));
    if (!best || total > best.total || (total === best.total && weakest > best.weakest)) {
      best = { groups: [first, second], total, weakest };
    }
  }
  return best ? best.groups : [items];
}
