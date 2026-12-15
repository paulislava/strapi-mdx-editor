import { registerCollectionService, withMdxViewSettings } from './components/CollectionService';
import { getTranslation } from './utils/getTranslation';
import { PLUGIN_ID } from './pluginId';
import { Initializer } from './components/Initializer';
import { ContentTypeEditorSelect, ContentTypeServiceSelect } from './components/ServiceSelect';
import { ContentTypeService } from './components/ContentTypeService';
import { setFragmentRelationProvider } from './fragmentRelation';

import type { StrapiApp } from '@strapi/strapi/admin';

// The builder supports options.* paths and custom input IDs beyond the types exported by Strapi.
type RegisteredField = Extract<
  Parameters<StrapiApp['customFields']['register']>[0],
  { name: string }
>;
const serviceInput = 'mdx-service-select';
const editorModeInput = 'mdx-editor-mode-select';
const contentTypeServiceInput = 'mdx-content-type-service';

type BuilderForms = {
  components?: {
    add: (entry: {
      id: string;
      component: typeof ContentTypeServiceSelect | typeof ContentTypeService;
    }) => void;
  };
  extendContentType?: (extension: {
    form: {
      base: () => [];
      advanced: () => {
        name: string;
        type: string;
        intlLabel: { id: string; defaultMessage: string };
      }[];
    };
  }) => void;
};

export default {
  register(app: StrapiApp) {
    // The built-in Content Manager registers its routes before project plugins.
    app.router?.addRoute(withMdxViewSettings);
    app.customFields.register({
      name: 'mdx',
      pluginId: PLUGIN_ID,
      type: 'richtext',
      intlLabel: {
        id: 'mdx.field.label',
        defaultMessage: 'MDX',
      },
      intlDescription: {
        id: 'mdx.field.description',
        defaultMessage: 'Markdown with JSX',
      },

      components: {
        Input: async () =>
          import(/* webpackChunkName: "mdx-editor" */ './components/Editor/Editor') as any,
      },
      options: {
        base: [
          {
            name: 'options.defaultEditor',
            type: editorModeInput,
            defaultValue: 'visual',
            intlLabel: { id: 'mdx.field.defaultEditor', defaultMessage: 'Редактор по умолчанию' },
          },
          {
            name: 'options.defaultService',
            type: serviceInput,
            intlLabel: { id: 'mdx.field.defaultService', defaultMessage: 'Сервис по умолчанию' },
          },
        ],
      } as unknown as RegisteredField['options'],
    });

    app.registerPlugin({
      id: PLUGIN_ID,
      initializer: Initializer,
      isReady: false,
      name: PLUGIN_ID,
      apis: { setFragmentRelationProvider },
    });
  },

  bootstrap(app: StrapiApp) {
    registerCollectionService(app);
    const forms = app.getPlugin('content-type-builder')?.apis?.forms as BuilderForms | undefined;
    forms?.components?.add({
      id: editorModeInput,
      component: ContentTypeEditorSelect,
    });
    forms?.components?.add({
      id: serviceInput,
      component: ContentTypeServiceSelect,
    });
    forms?.components?.add({
      id: contentTypeServiceInput,
      component: ContentTypeService,
    });
    forms?.extendContentType?.({
      form: {
        base: () => [],
        advanced: () => [
          {
            name: 'pluginOptions.mdx.service',
            type: contentTypeServiceInput,
            intlLabel: { id: 'mdx.contentType.service', defaultMessage: 'Сервис MDX' },
          },
        ],
      },
    });
  },

  async registerTrads(app: any) {
    const { locales } = app;

    const importedTranslations = await Promise.all(
      (locales as string[]).map((locale) => {
        return import(`./translations/${locale}.json`)
          .then(({ default: data }) => {
            return {
              data: getTranslation(data),
              locale,
            };
          })
          .catch(() => {
            return {
              data: {},
              locale,
            };
          });
      })
    );

    return importedTranslations;
  },
};
