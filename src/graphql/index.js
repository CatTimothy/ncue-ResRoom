import { getOperationAST } from 'graphql';
import { createSchema, createYoga } from 'graphql-yoga';
import { EXTENSIONS } from '../extensions/index.js';
import { authTypeDefs, createAuthResolvers } from './auth.js';
import { contentImagesTypeDefs, createContentImagesResolvers } from './content-images.js';
import { createExtensionsResolvers, extensionsTypeDefs, guardExtension } from './extensions.js';
import { createNavigationResolvers, navigationTypeDefs } from './navigation.js';
import { createSiteConfigResolvers, siteConfigTypeDefs } from './site-config.js';
import { createPagesResolvers, pagesTypeDefs } from './pages.js';
import { createVisitsResolvers, visitsTypeDefs } from './visits.js';
import { createSystemResolvers, systemTypeDefs } from './system.js';

const rootTypeDefs = /* GraphQL */ `
  scalar File

  enum ContentFormat {
    HTML
    MARKDOWN
  }

  type Query
  type Mutation
`;

// 不會改變公開內容的 mutation；其他 mutation 執行後呼叫 onContentChange（重新產生沒有 JavaScript 時的頁面）。
// 頁面的編輯者（顯示名稱）只顯示在有 JavaScript 的畫面，所以帳號的 mutation 都算在這裡
const NON_CONTENT_MUTATIONS = new Set([
  'login', 'logout', 'changePassword', 'setUserPassword', 'restartSite', 'createUser', 'setUserPermissions', 'setDisplayName', 'deleteUser', 'recordVisit',
  ...EXTENSIONS.flatMap((extension) => extension.passiveMutations),
]);

/** Yoga 的 plugin：會改變內容的 mutation 執行完後通知 */
const contentChangePlugin = (onContentChange) => ({
  onExecute({ args }) {
    const operation = getOperationAST(args.document, args.operationName);
    if (operation?.operation !== 'mutation') return undefined;
    const fields = operation.selectionSet.selections.map((selection) => selection.name?.value);
    if (fields.every((field) => NON_CONTENT_MUTATIONS.has(field))) return undefined;
    return { onExecuteDone: () => onContentChange() };
  },
});

/** Yoga 的 plugin：擴充功能處理帳號事件的結果（src/lib/auth-sync.js）放在回應的 extensions.authSync */
const authSyncPlugin = {
  onExecute: ({ args }) => ({
    onExecuteDone({ result, setResult }) {
      const sync = args.contextValue.authSync;
      if (sync && result && !(Symbol.asyncIterator in result)) setResult({ ...result, extensions: { ...result.extensions, authSync: sync } });
    },
  }),
};

export function createGraphQLHandler({ db, storage, sessions, production, allowedOrigins, restart = null, onContentChange = () => {} }) {
  const deps = { db, storage, sessions };
  return createYoga({
    schema: createSchema({
      typeDefs: [
        rootTypeDefs,
        authTypeDefs,
        pagesTypeDefs,
        ...EXTENSIONS.flatMap((extension) => extension.typeDefs),
        contentImagesTypeDefs,
        visitsTypeDefs,
        siteConfigTypeDefs,
        navigationTypeDefs,
        extensionsTypeDefs,
        systemTypeDefs,
      ],
      resolvers: [
        createAuthResolvers(deps),
        createPagesResolvers(deps),
        ...EXTENSIONS.flatMap((extension) => extension.createResolvers.map((create) => guardExtension(db, extension, create(deps)))),
        createContentImagesResolvers(deps),
        createVisitsResolvers(deps),
        createSiteConfigResolvers(deps),
        createNavigationResolvers(deps),
        createExtensionsResolvers(deps),
        createSystemResolvers({ restart }),
      ],
    }),
    context: ({ request }) => sessions.current(request.headers.get('cookie')),
    cors: allowedOrigins.length ? { origin: allowedOrigins, credentials: true } : false,
    graphiql: !production,
    // 大小上限由 src/http/request-guard.js 把關（有帳號的人上傳照片不限大小）；yoga 預設的 25 MB 會擋掉大型 RAW 檔
    maxRequestBodySize: false,
    plugins: [contentChangePlugin(onContentChange), authSyncPlugin],
    logging: 'warn',
  });
}
