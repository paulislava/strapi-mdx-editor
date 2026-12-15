export default [
  {
    method: 'GET',
    path: '/collection-service/:uid',
    handler: 'collectionService.find',
    config: { policies: ['admin::isAuthenticatedAdmin'] },
  },
  {
    method: 'PUT',
    path: '/collection-service/:uid',
    handler: 'collectionService.update',
    config: { policies: ['admin::isAuthenticatedAdmin'] },
  },
  {
    method: 'GET',
    path: '/services',
    handler: 'components.services',
    config: {
      policies: ['admin::isAuthenticatedAdmin'],
    },
  },
  {
    method: 'GET',
    path: '/pr-components',
    handler: 'components.prComponents',
    config: { policies: ['admin::isAuthenticatedAdmin'] },
  },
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
  {
    method: 'GET',
    path: '/autofix/:id',
    handler: 'autofix.status',
    config: {
      policies: ['admin::isAuthenticatedAdmin'],
    },
  },
];
