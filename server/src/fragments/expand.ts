import type { Core } from '@strapi/strapi';
import type { VisualMdxNode } from '@paulislava/mdx-editor-frontend/visual-parser';
import { fragmentTypeId } from '../constants';

const referenceMarker = /^\{\s*\/\*\s*mdx-fragment:([A-Za-z0-9_-]+)\s*\*\/\s*\}$/;
const maxReferenceDepth = 32;
const maxReferences = 256;

type Reference = { id: string; start: number; end: number; indent: string };

export const mayContainFragmentReference = (source: string) =>
  /\{[^\S\r\n]*\/\*[^\S\r\n]*mdx-fragment:[A-Za-z0-9_-]+[^\S\r\n]*\*\/[^\S\r\n]*\}/.test(source);

function collectReferences(node: VisualMdxNode, source: string, references: Reference[]) {
  if (node.type === 'mdxFlowExpression') {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;

    const raw = source.slice(start, end);
    const id = !/[\r\n]/.test(raw) && referenceMarker.exec(raw)?.[1];
    if (!id) return;

    const lineStart =
      Math.max(source.lastIndexOf('\n', start - 1), source.lastIndexOf('\r', start - 1)) + 1;
    const indent = source.slice(lineStart, start);
    const suffix = source.slice(end).split(/[\r\n]/, 1)[0];
    if (!/[^ \t]/.test(indent + suffix)) {
      references.push({ id, start, end, indent });
    }
  }

  node.children?.forEach((child) => collectReferences(child, source, references));
}

function formatReplacement(replacement: string, before: string, after: string, indent: string) {
  if (!replacement.trim()) return replacement;

  const previousLineEnding = before.match(/[^ \t\r\n][^\r\n]*(\r\n|\r|\n)[ \t]*$/)?.[1];
  const nextLineEnding = after.match(/^[ \t]*(\r\n|\r|\n)[ \t]*[^ \t\r\n]/)?.[1];
  const prefix =
    previousLineEnding && !/^[ \t]*[\r\n]/.test(replacement) ? previousLineEnding + indent : '';
  const suffix = nextLineEnding && !/[\r\n][ \t]*$/.test(replacement) ? nextLineEnding : '';
  const body = indent
    ? replacement.replace(/(\r\n|\r|\n)(?=[^\r\n])/g, `$1${indent}`)
    : replacement;

  return prefix + body + suffix;
}

export class FragmentReferenceError extends Error {}

type ExpansionOptions = {
  ownerDocumentId?: string;
  onReference?: () => void;
  onUnavailable?: (error: FragmentReferenceError) => void;
};

export type FragmentReader = (documentId: string) => Promise<{ Content?: string | null } | null>;

export const readFragmentContent = (strapi: Core.Strapi, documentId: string) =>
  strapi.db.query(fragmentTypeId).findOne({ where: { documentId }, select: ['Content'] });

export function createFragmentExpander(
  strapi: Core.Strapi,
  read: FragmentReader = (documentId) => readFragmentContent(strapi, documentId)
) {
  const lookups = new Map<string, ReturnType<FragmentReader>>();

  function findFragment(documentId: string) {
    let lookup = lookups.get(documentId);
    if (!lookup) {
      lookup = read(documentId);
      lookups.set(documentId, lookup);
    }
    return lookup;
  }

  return async function expandFragments(
    source: string,
    options: ExpansionOptions = {}
  ): Promise<string> {
    let remainingReferences = maxReferences;
    const ancestors = options.ownerDocumentId ? [options.ownerDocumentId] : [];

    async function expand(current: string, chain: string[]): Promise<string> {
      if (!mayContainFragmentReference(current)) return current;

      const { parseVisualMdx } = await import('@paulislava/mdx-editor-frontend/visual-parser');
      const references: Reference[] = [];
      collectReferences(parseVisualMdx(current), current, references);
      if (references.length === 0) return current;

      options.onReference?.();
      const parts: string[] = [];
      let offset = 0;
      for (const { id, start, end, indent } of references) {
        const before = current.slice(offset, start);
        parts.push(before);
        offset = end;

        try {
          if (chain.includes(id)) {
            throw new FragmentReferenceError(`Циклическая ссылка на MDX-фрагмент «${id}».`);
          }
          if (chain.length >= maxReferenceDepth || remainingReferences-- <= 0) {
            throw new FragmentReferenceError(
              `Слишком много вложенных MDX-фрагментов в ссылке «${id}».`
            );
          }
          const fragment = await findFragment(id);
          if (!fragment) {
            throw new FragmentReferenceError(`MDX-фрагмент «${id}» не найден.`);
          }

          const replacement = await expand(fragment.Content ?? '', [...chain, id]);
          parts.push(formatReplacement(replacement, before, current.slice(end), indent));
        } catch (error) {
          if (!(error instanceof FragmentReferenceError) || !options.onUnavailable) throw error;
          options.onUnavailable(error);
        }
      }

      parts.push(current.slice(offset));
      return parts.join('');
    }

    return expand(source, ancestors);
  };
}
