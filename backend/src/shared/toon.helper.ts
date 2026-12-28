/**
 * Lazy ESM loader for @toon-format/toon.
 *
 * The package ships as ESM-only (.mjs), which cannot be require()'d from a
 * CommonJS NestJS process. We use a dynamic import() with a workaround to
 * prevent TypeScript from converting it to require().
 */

let _encode: ((data: unknown) => string) | null = null;

export async function toonEncode(data: unknown): Promise<string> {
  if (!_encode) {
    // Use a workaround to prevent TypeScript from converting dynamic import to require()
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const mod = await (async () => {
      // Use eval to prevent TypeScript from converting to require()
      // eslint-disable-next-line no-eval
      return eval('import("@toon-format/toon")');
    })();
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    _encode = mod.encode as (data: unknown) => string;
  }
  return _encode(data);
}
