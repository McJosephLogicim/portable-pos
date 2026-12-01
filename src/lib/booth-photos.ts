export const MAX_BOOTH_PHOTOS = 8;

export function privateCommandPhotos(action: unknown) {
  return action === "open" || action === "close";
}
