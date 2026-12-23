/** Thrown when a save would overwrite a change made on another device. */
export class ChangedElsewhereError extends Error {}

/**
 * Three-way merge of an edit form with a newer stored copy. Fields the user did not touch take
 * the newer value; fields they did touch keep theirs. `conflicts` lists the fields both sides
 * changed to different values.
 */
export function mergeEdits<T extends object>(base: T, mine: T, theirs: T): { merged: T; conflicts: (keyof T)[] } {
  const merged = { ...mine };
  const conflicts: (keyof T)[] = [];
  for (const key of Object.keys(mine) as (keyof T)[]) {
    if (mine[key] === base[key]) merged[key] = theirs[key];
    else if (theirs[key] !== base[key] && theirs[key] !== mine[key]) conflicts.push(key);
  }
  return { merged, conflicts };
}
