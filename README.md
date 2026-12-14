# mdx

Плагин добавляет в Strapi поле MDX с визуальным редактором и режимом исходного кода.

## Сервисы предпросмотра

При необходимости задайте в `config/plugins.ts` сервисы с адресом MDX story и манифеста компонентов каждого сервиса.

```ts
export default () => ({
  mdx: {
    config: {
      services: {
        portal: {
          label: 'Портал',
          storybookUrl: 'https://portal.example.org/iframe.html?viewMode=story&id=example-mdx--default',
          typesUrl: 'https://portal.example.org/mdx-components.json',
        },
        help: {
          label: 'Помощь',
          storybookUrl: 'https://help.example.org/iframe.html?viewMode=story&id=example-mdx--default',
          typesUrl: 'https://help.example.org/mdx-components.json',
        },
      },
    },
  },
});
```

Объект также можно передать JSON-переменной `MDX_SERVICES`. Адреса Storybook должны быть разрешены в Strapi `frame-src` и доступны браузеру редактора. Токены манифестов задаются через необязательные `authHeader` или `authProxyToken`. Адрес Storybook выдаётся админке целиком и должен быть без секретов.

При двух и более сервисах в поле можно выбрать сервис для подсказок компонентов и предпросмотра. Пункт «Все сервисы» использует объединённый манифест и Storybook первого сервиса в конфигурации. Ключи в `services` задают постоянные slug, а `label` задаёт название в списке. Существующая настройка `typesUrl` или `typesConfigs` вместе с `STRAPI_ADMIN_MDX_PREVIEW_URL` по-прежнему работает.

Если `services` задан вместе с `typesConfigs`, дополнительные манифесты из `typesConfigs` попадают в общий набор и проверку сохранения. Отдельные сервисы в списке создаёт только `services`.

Режим и сервис по умолчанию для поля задаются в Content-Type Builder. Последний ручной выбор имеет приоритет и сохраняется в текущем браузере отдельно для администратора, коллекции и поля.

## Releases

`.github/workflows/publish.yml` builds every same-repository pull request and publishes a unique prerelease to the `canary` npm dist-tag. Pushes to `main` or `master` publish the next patch version to `latest` and create a matching Git tag. Fork pull requests do not publish.

Publishing uses npm Trusted Publishing (OIDC) for `paulislava/strapi-mdx-editor` and workflow `publish.yml`; no npm token is stored in GitHub. Build dependencies run on Node 20, while publishing runs on Node 24 with a current npm CLI.
