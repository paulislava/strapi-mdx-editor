/**
 * Проверяет MDX общим компилятором MDX 3, который используют предпросмотр и сайты.
 * JavaScript не выполняется: валидатор не создаёт React element и не требует scope.
 * При отсутствии манифеста пропускается только проверка реестра компонентов.
 */

export type MdxCompilePoint = {
  line: number;
  column: number;
  offset?: number;
};

export type MdxCompileError = {
  message: string;
  line?: number;
  column?: number;
  place?: MdxCompilePoint | { start: MdxCompilePoint; end?: MdxCompilePoint };
};

// Плоская форма сохраняет сужение результата при strictNullChecks: false в SDK Strapi.
export type MdxCompileResult = {
  ok: boolean;
  error: MdxCompileError | null;
};

export const getMdxCompileError = (error: any): MdxCompileError => {
  const point = error?.place?.start || error?.place;
  return {
    message: typeof error?.message === 'string' ? error.message : 'Не удалось разобрать MDX',
    line: error?.line ?? point?.line,
    column: error?.column ?? point?.column,
    place: error?.place,
  };
};

export const checkMdxCompiles = async (
  source: string | null | undefined,
  knownComponents: Set<string> | null
): Promise<MdxCompileResult> => {
  if (!source || !source.trim()) {
    return { ok: true, error: null };
  }

  try {
    // Native import нужен и для CJS-, и для MJS-сборки SDK: общий компилятор — ESM.
    const { compileMdx } = await import('@paulislava/mdx-editor-frontend/compiler');
    await compileMdx(source, { knownComponents, unknownComponents: 'error' });
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: getMdxCompileError(error) };
  }
};
