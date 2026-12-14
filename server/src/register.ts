import type { Core } from '@strapi/strapi';
import { PLUGIN_ID } from './pluginId';
import { registerFragmentContentApi } from './fragments/content-api';
import { createSaveGuardMiddleware } from './validation/save-guard-middleware';

const register = ({ strapi }: { strapi: Core.Strapi }) => {
  strapi.customFields.register({ name: 'mdx', type: 'richtext', plugin: PLUGIN_ID });

  // Проверяет длину string-полей и MDX-поля, превращает низкоуровневые ошибки БД
  // в понятные при create/update/publish любого content-type. См. server/src/validation.
  // `as any`: тип Middleware в @strapi/types — сложный условный тип по всем
  // action-ам Document Service, который нецелесообразно повторять вручную здесь.
  strapi.documents.use(createSaveGuardMiddleware(strapi) as any);
  registerFragmentContentApi(strapi);
};

export default register;
