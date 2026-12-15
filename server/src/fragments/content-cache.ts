import type { Core } from '@strapi/strapi';
import { fragmentTypeId } from '../constants';
import { readFragmentContent, type FragmentReader } from './expand';

const maxEntries = 256;

type FragmentValue = NonNullable<Awaited<ReturnType<FragmentReader>>>;

export function createFragmentContentCache(strapi: Core.Strapi) {
  const entries = new Map<string, FragmentValue>();
  const pending = new Map<string, ReturnType<FragmentReader>>();

  const invalidate = (documentId: string) => {
    entries.delete(documentId);
    pending.delete(documentId);
  };

  const remember = (documentId: string, entry: FragmentValue) => {
    entries.delete(documentId);
    entries.set(documentId, entry);
    if (entries.size > maxEntries) {
      const oldest = entries.keys().next();
      if (!oldest.done) entries.delete(oldest.value);
    }
  };

  const read: FragmentReader = (documentId) => {
    // An uncommitted value must stay local to the transaction that read it.
    if (strapi.db.inTransaction?.()) return readFragmentContent(strapi, documentId);

    const active = pending.get(documentId);
    if (active) return active;

    const where = { documentId };
    const cached = entries.get(documentId);
    const load = async (isCurrent: () => boolean) => {
      const repository = strapi.db.query(fragmentTypeId);
      if (cached) {
        // Check the stored text without returning it. This also catches writes with identical timestamps.
        const row = await repository.findOne({
          where: { ...where, Content: { $eq: cached.Content ?? null } },
          select: ['id'],
        });
        if (!isCurrent()) return read(documentId);
        if (row) {
          remember(documentId, cached);
          return cached;
        }
        entries.delete(documentId);
      }

      const row = await readFragmentContent(strapi, documentId);
      if (!isCurrent()) return read(documentId);
      if (!row) return null;

      const value = { Content: row.Content };
      remember(documentId, value);
      return value;
    };

    const lookup: ReturnType<FragmentReader> = load(
      () => pending.get(documentId) === lookup
    ).finally(() => {
      if (pending.get(documentId) === lookup) pending.delete(documentId);
    });
    pending.set(documentId, lookup);
    return lookup;
  };

  return { read, invalidate };
}
