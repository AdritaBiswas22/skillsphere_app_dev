/**
 * Prisma turns `contains` into SQL `ILIKE '%text%'` without escaping, so "%" or "_"
 * typed by a user would act as wildcards. Escape them (and the escape character itself).
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}
