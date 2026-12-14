import { errors } from '@strapi/utils';

/**
 * @strapi/database уже мапит часть низкоуровневых ошибок Postgres в свои ValidationError
 * (см. PostgresDialect.transformErrors в node_modules/@strapi/database: 23502 -> NotNullError,
 * invalid date/time/relation), а Document Service дополнительно оборачивает их в
 * ValidationError через встроенный databaseErrorsMiddleware. Но частые в этом проекте коды
 * (переполнение varchar, конфликт unique-поля, недостающий foreign key) там не покрыты и
 * долетают как сырая ошибка драйвера pg -> формируется голый 500 без объяснения причины.
 * Этот модуль закрывает именно этот пробел, тем же паттерном, что и core-мидлварь Strapi.
 */

type PgLikeError = Error & {
  code?: string;
  column?: string;
  detail?: string;
  table?: string;
  constraint?: string;
};

// Любой код ошибки Postgres (SQLSTATE) — ровно 5 символов, цифры/заглавные буквы.
// Отличает реальные ошибки Postgres от посторонних JS/Node-ошибок, у которых тоже
// бывает поле .code (например ENOENT, ECONNREFUSED — не 5 символов).
const PG_SQLSTATE_RE = /^[0-9A-Z]{5}$/;

const isPgError = (error: unknown): error is PgLikeError =>
  error instanceof Error &&
  typeof (error as PgLikeError).code === 'string' &&
  PG_SQLSTATE_RE.test((error as PgLikeError).code as string);

// Для not_null_violation (23502) Postgres кладёт имя поля прямо в error.column.
// Для unique_violation (23505) и foreign_key_violation (23503) column почти всегда пуст —
// имя поля приходит внутри error.detail в формате `Key (column_name)=(value) ...`.
const DETAIL_KEY_RE = /Key \(([^)]+)\)=/;

/** Имя поля без оформления — используется и в тексте сообщения, и в details.errors[].path. */
const resolveColumnName = (error: PgLikeError): string | undefined =>
  error.column || error.detail?.match(DETAIL_KEY_RE)?.[1];

const humanizeColumn = (columnName: string | undefined) =>
  columnName ? `«${columnName}»` : 'одно из полей';

const PG_ERROR_MESSAGE_BUILDERS: Record<
  string,
  (error: PgLikeError, columnName: string | undefined) => string
> = {
  // string_data_right_truncation — значение не влезает в ограничение длины поля в БД.
  '22001': (_error, columnName) =>
    `Значение в поле ${humanizeColumn(
      columnName
    )} длиннее, чем допускает база данных. Сократите текст и попробуйте сохранить снова.`,
  // unique_violation
  '23505': (_error, columnName) =>
    `Значение в поле ${humanizeColumn(
      columnName
    )} должно быть уникальным, но такое значение уже используется в другой записи.`,
  // not_null_violation
  '23502': (_error, columnName) => `Поле ${humanizeColumn(columnName)} обязательно к заполнению.`,
  // foreign_key_violation — .detail на реальном Postgres содержит
  // `Key (column)=(value) is not present in table "...".`, тот же формат, что и unique_violation.
  '23503': (error, columnName) =>
    `Не удалось сохранить связанную запись${
      columnName ? ` в поле ${humanizeColumn(columnName)}` : ''
    }${
      error.constraint ? ` (ограничение внешнего ключа «${error.constraint}»)` : ''
    }. Проверьте связанные поля.`,
};

/**
 * Если error — ошибка Postgres (валидный SQLSTATE-код), возвращает человекочитаемый
 * ApplicationError/ValidationError с этой ошибкой в качестве причины (`cause`):
 * - для распознанных кодов (см. PG_ERROR_MESSAGE_BUILDERS) — точное сообщение с полем;
 * - для любого другого кода Postgres — общее, но осмысленное сообщение с кодом ошибки,
 *   вместо того чтобы молча провалиться в голый 500 (плюс warn в лог для последующего
 *   разбора и добавления в список выше).
 * Если error не похож на ошибку Postgres (нет валидного SQLSTATE-кода) — возвращает
 * исходную ошибку без изменений, чтобы не глушить прочие типы ошибок.
 */
export const mapDatabaseError = (error: unknown): unknown => {
  if (!isPgError(error)) {
    return error;
  }

  const buildMessage = PG_ERROR_MESSAGE_BUILDERS[error.code as string];

  if (!buildMessage) {
    strapi.log.warn(
      `[mdx validation] нераспознанный код ошибки Postgres ${error.code}: ${error.message}`
    );

    const fallbackMessage = `Не удалось сохранить запись из-за ошибки базы данных (код ${error.code}). Сообщите об этом разработчикам, приложив код ошибки.`;
    const mapped = new errors.ValidationError(fallbackMessage);
    (mapped as Error & { cause?: unknown }).cause = error;

    return mapped;
  }

  const columnName = resolveColumnName(error);
  const message = buildMessage(error, columnName);

  const mapped = new errors.ValidationError(message, {
    errors: columnName ? [{ path: [columnName], message }] : [],
  });

  // Сохраняем исходную ошибку для логов/трассировки, не показывая её пользователю.
  (mapped as Error & { cause?: unknown }).cause = error;

  return mapped;
};
