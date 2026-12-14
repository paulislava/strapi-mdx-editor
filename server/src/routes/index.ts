export default [
  {
    method: 'GET',
    path: '/components',
    handler: 'components.index',
    config: {
      auth: false,
    },
  },
  {
    method: 'GET',
    path: '/fragments',
    handler: 'fragment.findMany',
    config: {
      auth: false,
    },
  },
  {
    method: 'POST',
    path: '/autofix',
    handler: 'autofix.fix',
    config: {
      policies: ['admin::isAuthenticatedAdmin'],
    },
  },
];
