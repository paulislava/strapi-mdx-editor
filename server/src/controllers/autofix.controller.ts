import { randomUUID } from 'node:crypto';
import type { Context } from 'koa';
import { PLUGIN_ID } from '../pluginId';
import type { AutofixRequest, AutofixResult, MdxRenderError } from '../services/autofix.service';

const MAX_ERRORS = 20;
const MAX_ACTIVE_JOBS = 4;
const MAX_TRACKED_JOBS = 32;
// Token counting and generation can each require a request, OAuth and a retry.
const PENDING_TTL_MS = 31 * 60_000;
const RESULT_TTL_MS = 5 * 60_000;

type BackgroundJob = {
  owner: string;
  result?: AutofixResult;
  expiresAt: number;
  timer: NodeJS.Timeout;
};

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

function sendError(ctx: Context, status: number, message: string) {
  ctx.send({ data: null, error: { status, message } }, status);
}

function sendResult(ctx: Context, result: AutofixResult) {
  if ('error' in result) {
    sendError(ctx, result.status, result.error);
    return;
  }

  ctx.send(result);
}

function getOwner(ctx: Context) {
  const id = ctx.state.user?.id;
  if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return String(id);
  if (typeof id === 'string' && /^[1-9][0-9]*$/.test(id)) return id;

  sendError(ctx, 401, 'Войдите в админку Strapi.');
  return undefined;
}

export default ({ strapi }) => {
  const jobs = new Map<string, BackgroundJob>();
  const activeOwners = new Set<string>();

  function expireJob(id: string, ttl: number) {
    const timer = setTimeout(() => jobs.delete(id), ttl).unref();
    return { timer, expiresAt: Date.now() + ttl };
  }

  return {
    async fix(ctx: Context) {
      const body = ctx.request.body as
        | (Partial<AutofixRequest> & { background?: boolean })
        | undefined;

      if (typeof body?.source !== 'string' || !body.source.trim()) {
        ctx.badRequest('Передайте исходный текст MDX.');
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

      const background = body.background === true;
      if (background) ctx.set('Cache-Control', 'no-store');
      const owner = getOwner(ctx);
      if (owner === undefined) return;

      if (activeOwners.has(owner)) {
        sendError(ctx, 429, 'Ваше автоисправление MDX уже выполняется.');
        return;
      }
      if (activeOwners.size >= MAX_ACTIVE_JOBS || (background && jobs.size >= MAX_TRACKED_JOBS)) {
        sendError(ctx, 429, 'Автоисправление MDX занято. Повторите попытку позже.');
        return;
      }

      const autofix = strapi.plugin(PLUGIN_ID).service('autofix');
      if (!background) {
        activeOwners.add(owner);
        try {
          sendResult(ctx, await autofix.fix(body));
        } finally {
          activeOwners.delete(owner);
        }
        return;
      }

      const id = randomUUID();
      const job = { owner, ...expireJob(id, PENDING_TTL_MS) };
      jobs.set(id, job);
      activeOwners.add(owner);
      const { source, errors, singleError } = body;

      const complete = (result: AutofixResult) => {
        activeOwners.delete(owner);
        clearTimeout(job.timer);
        if (!jobs.has(id) || job.expiresAt <= Date.now()) {
          jobs.delete(id);
          return;
        }

        jobs.set(id, { owner, result, ...expireJob(id, RESULT_TTL_MS) });
      };

      void Promise.resolve()
        .then(() => autofix.fix({ source, errors, singleError }))
        .then(complete, () =>
          complete({ status: 502, error: 'Не удалось выполнить автоисправление MDX.' })
        );
      ctx.send({ id }, 202);
    },

    status(ctx: Context) {
      ctx.set('Cache-Control', 'no-store');
      const owner = getOwner(ctx);
      if (owner === undefined) return;

      const job = jobs.get(ctx.params.id);
      if (!job || job.owner !== owner || job.expiresAt <= Date.now()) {
        sendError(ctx, 404, 'Автоисправление MDX не найдено или срок хранения результата истёк.');
        return;
      }

      if (job.result) sendResult(ctx, job.result);
      else ctx.send({ status: 'pending' });
    },
  };
};
