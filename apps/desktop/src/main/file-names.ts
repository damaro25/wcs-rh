/** File names the interface may propose for a download: a plain name with a known extension. */
export function isSafeFileName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length <= 120 &&
    /^[\p{L}\p{N} ._-]+\.(xlsx|pdf|csv)$/u.test(name) &&
    !name.startsWith('.')
  );
}
