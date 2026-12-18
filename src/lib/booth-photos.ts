export const MAX_BOOTH_PHOTOS = 8;

export function privateCommandPhotos(action: unknown, command?: { details?: unknown } | null) {
  return action === "open" || action === "close" || (action === "profile" && Boolean(command?.details));
}

/** ID photos in staff details: private to the person and the owners. */
export function documentCommandPhotos(action: unknown, command?: { details?: unknown } | null) {
  return action === "profile" && Boolean(command?.details);
}
