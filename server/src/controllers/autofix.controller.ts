import type { Context } from 'koa';
import { PLUGIN_ID } from '../pluginId';
import type { AutofixRequest, MdxRenderError } from '../services/autofix.service';

const MAX_SOURCE_LENGTH = 24_000;
const MAX_ERRORS = 20;

function isDiagnostic(value: unknown): value is MdxRenderError {
  if (!value || typeof value !== 'object' || !('message' in value)) return false;
  const { message, line, column } = value as MdxRenderError;
  return (
    typeof message === 'string' &&
    message.length <= 2000 &&
    (line === undefined || (Number.isSafeInteger(line) && line > 0)) &&
    (column === undefined || (Number.isSafeInteger(column) && column > 0))
  );
}

export default ({ strapi }) => ({
  async fix(ctx: Context) {
    const body = ctx.request.body as Partial<AutofixRequest> | undefined;

    if (typeof body?.source !== 'string' || !body.source.trim()) {
      ctx.badRequest('Передайте исходный текст MDX.');
      return;
    }
    if (body.source.length > MAX_SOURCE_LENGTH) {
      ctx.badRequest('Для автоисправления можно отправить до 24 000 символов MDX.');
      return;
    }
    if (
      (body.errors !== undefined &&
        (!Array.isArray(body.errors) ||
          body.errors.length > MAX_ERRORS ||
          !body.errors.every(isDiagnostic))) ||
      (body.singleError !== undefined && !isDiagnostic(body.singleError))
    ) {
      ctx.badRequest('Некорректный список ошибок MDX.');
      return;
    }

    const autofix = strapi.plugin(PLUGIN_ID).service('autofix');
    const result = await autofix.fix(body);

    if ('error' in result) {
      const status = result.status;
      ctx.send({ data: null, error: { status, message: result.error } }, status);
      return;
    }

    ctx.send(result);
  },
});
