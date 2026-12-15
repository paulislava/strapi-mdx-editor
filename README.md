# mdx

Плагин добавляет в Strapi поле MDX с визуальным редактором и режимом исходного кода.

## Сервисы предпросмотра

При необходимости задайте в `config/plugins.ts` сервисы с адресом MDX story и манифеста компонентов каждого сервиса.

```ts
export default ({ env }) => ({
  mdx: {
    config: {
      // Источники для «Всех сервисов». Без этих строк используются первый
      // Storybook и объединённый манифест.
      defaultStorybookService: 'portal',
      defaultTypesService: 'help',
      // Серверная проверка MDX и известных компонентов при сохранении.
      validationEnabled: true,
      validateKnownComponents: true,
      services: {
        portal: {
          label: 'Портал',
          storybookUrl: 'https://portal.example.org/iframe.html?viewMode=story&id=example-mdx--default',
          typesUrl: 'https://portal.example.org/mdx-components.json',
          // Необязательные параметры авторизации манифеста.
          authHeader: env('MDX_PORTAL_TYPES_AUTH_HEADER'),
          authProxyToken: env('MDX_PORTAL_TYPES_PROXY_TOKEN'),
        },
        help: {
          label: 'Помощь',
          storybookUrl: 'https://help.example.org/iframe.html?viewMode=story&id=example-mdx--default',
          typesUrl: 'https://help.example.org/mdx-components.json',
        },
      },
      // Дополнительные типы для объединённого манифеста и проверки сохранения.
      typesConfigs: [
        {
          url: 'https://shared.example.org/mdx-components.json',
          authHeader: env('MDX_SHARED_TYPES_AUTH_HEADER'),
          authProxyToken: env('MDX_SHARED_TYPES_PROXY_TOKEN'),
        },
      ],
    },
  },
});
```

Объект также можно передать JSON-переменной `MDX_SERVICES`. Адреса Storybook должны быть разрешены в Strapi `frame-src` и доступны браузеру редактора. Токены манифестов задаются через необязательные `authHeader` или `authProxyToken`. Адрес Storybook выдаётся админке целиком и должен быть без секретов.

Для личного предпросмотра с frontend PR добавьте `pr` к нужным сервисам.
Шестерёнка справа от выбора сервиса открывает настройки в редакторе.
В сайдбаре записи номер вводят в отдельном поле под выбором сервиса.
Пункт «По умолчанию» в редакторе наследует сервис из настроек поля или
родительской коллекции, в том числе для MDX внутри Dynamic Zone.
Плагин запоминает номер отдельно для пользователя, записи и сервиса в этом
браузере. Пустое поле возвращает обычный стенд. Это предпочтение не меняет
контент, настройки коллекции или каталог для серверной валидации.

```js
pr: {
  // {pr} подставляется в имя хоста. Укажите оба URL того же сервиса.
  typesUrl: 'https://pr-{pr}-blog.dev.example.com/blog/mdx-components.json',
  storybookUrl: 'https://pr-{pr}-blog-sb.dev.example.com/iframe.html?viewMode=story&id=example-mdx--default',
  // Опционально, только для получения манифеста сервером Strapi.
  authProxyToken: env('BLOG_PR_AUTH_PROXY_TOKEN'),
},
```

При двух и более сервисах в поле можно выбрать сервис для подсказок компонентов и предпросмотра. Пункт «Все сервисы» использует объединённый манифест и Storybook первого сервиса в конфигурации. Ключи в `services` задают постоянные slug, а `label` задаёт название в списке. Существующая настройка `typesUrl` или `typesConfigs` вместе с `STRAPI_ADMIN_MDX_PREVIEW_URL` по-прежнему работает.

Необязательные `defaultTypesService` и `defaultStorybookService` задают slug сервиса для типов и предпросмотра в режиме «Все сервисы». При выборе отдельного сервиса используются его собственные типы и Storybook. Проверка при сохранении учитывает все настроенные манифесты.

Если `services` задан вместе с `typesConfigs`, дополнительные манифесты из `typesConfigs` попадают в общий набор и проверку сохранения. Отдельные сервисы в списке создаёт только `services`.

Режим и сервис по умолчанию для поля задаются в Content Type Builder. Последний ручной выбор имеет приоритет и сохраняется в текущем браузере отдельно для администратора, коллекции и поля.

## Сервис типа контента и представления

В Content Type Builder настройка «Сервис MDX» находится в расширенных настройках Collection Type и Single Type. В списке показано `slug (Title)`, в схеме сохраняется slug. В настройках представления Content Manager можно задать другой сервис. В сайдбаре создания и редактирования записи можно выбрать сервис для текущего пользователя. Пункт «Все сервисы» в представлении и сайдбаре явно включает общее окружение предпросмотра.

Приоритет для каждого поля MDX, включая компоненты и динамические зоны:

1. Ручной выбор в самом поле.
2. Настройка поля в представлении, затем настройка поля в схеме.
3. Ручной выбор в сайдбаре записи.
4. Настройка представления корневого типа контента.
5. Настройка схемы корневого типа контента.
6. «Все сервисы».

Фрагменты файлов `schema.json` ниже используют JSONC для пояснений. В schema.json комментарии удалите. Для Single Type форма `pluginOptions` такая же.

```jsonc
{
  // Collection Type. Для Single Type укажите "singleType".
  "kind": "collectionType",
  "pluginOptions": {
    "mdx": {
      // Slug из config.mdx.services. Удалите ключ для общего окружения.
      "service": "portal"
    }
  },
  "attributes": {
    "body": {
      "type": "customField",
      "customField": "plugin::mdx.mdx",
      "options": {
        // Удалите ключ, чтобы поле наследовало сервис записи и типа контента.
        // "__all__" явно выбирает общее окружение для этого поля.
        "defaultService": "help",
        // "visual" включает визуальный режим, "mdx" открывает исходный код.
        "defaultEditor": "visual"
      }
    }
  }
}
```

Совместимая конфигурация с одним манифестом:

```ts
export default ({ env }) => ({
  mdx: {
    config: {
      // Для прежней конфигурации без services.
      typesUrl: 'https://portal.example.org/mdx-components.json',
      typesAuthHeader: env('MDX_TYPES_AUTH_HEADER'),
      typesAuthProxyToken: env('MDX_TYPES_PROXY_TOKEN'),
      // URL предпросмотра задаётся в STRAPI_ADMIN_MDX_PREVIEW_URL.
      validationEnabled: true,
    },
  },
});
```

## Releases

`.github/workflows/publish.yml` builds every same-repository pull request and publishes a unique prerelease to the `canary` npm dist-tag. Pushes to `main` or `master` publish the next patch version to `latest` and create a matching Git tag. Fork pull requests do not publish.

Publishing uses npm Trusted Publishing (OIDC) for `paulislava/strapi-mdx-editor` and workflow `publish.yml`; no npm token is stored in GitHub. Build dependencies run on Node 20, while publishing runs on Node 24 with a current npm CLI.
