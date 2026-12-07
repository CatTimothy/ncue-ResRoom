import { isObject, isValidSetting, publicSettings, settingDefinition, settingsError } from '../../web/src/shared/extensionSettings.js';
import { EXTENSIONS } from '../extensions/index.js';
import { extensionStates, isExtensionEnabled } from '../extensions/state.js';
import { fail, gqlError } from '../lib/errors.js';
import { withPermission } from '../lib/guards.js';

export const extensionsTypeDefs = /* GraphQL */ `
  "擴充功能：最新消息、活動剪影等網站功能。停用時網址、選單連結與 API 都不提供，但資料會保留"
  type Extension {
    "英文大寫的代號，也是 NavService 的值"
    key: String!
    label: String!
    description: String!
    "第一層網址，例如 /announcements"
    path: String!
    "隨系統提供"
    system: Boolean!
    enabled: Boolean!
    "細項設定的值（JSON 物件），項目見 web/src/extensions/<資料夾>/meta.js 的 settings；沒有設定的是預設值"
    settings: String!
    "已經設定的 secret 設定（例如 API 權杖）；它們在 settings 裡一律是空字串，不會公開"
    secretsSet: [String!]!
  }

  extend type Query {
    "所有擴充功能，依畫面上的順序；不需登入"
    extensions: [Extension!]!
  }

  extend type Mutation {
    "啟用時，若頁首選單沒有這項功能，加到主選單的最後"
    setExtensionEnabled(key: String!, enabled: Boolean!): Extension!
    "settings 是 JSON 物件，只需要寫要改的項目"
    setExtensionSettings(key: String!, settings: String!): Extension!
  }
`;

/** 停用的擴充功能：它的 Query 與 Mutation 欄位一律回傳錯誤 */
export function guardExtension(db, extension, resolvers) {
  const guard = (fields) => Object.fromEntries(Object.entries(fields).map(([name, resolve]) => [
    name,
    async (...args) => {
      if (!(await isExtensionEnabled(db, extension.key))) throw gqlError(`「${extension.label}」功能已停用`, 'EXTENSION_DISABLED');
      return resolve(...args);
    },
  ]));
  return {
    ...resolvers,
    ...(resolvers.Query && { Query: guard(resolvers.Query) }),
    ...(resolvers.Mutation && { Mutation: guard(resolvers.Mutation) }),
  };
}

export function createExtensionsResolvers({ db }) {
  const list = async () => (await extensionStates(db))
    .map(({ extension, enabled, settings }) => {
      const visible = publicSettings(extension, settings);
      return { ...extension, enabled, settings: JSON.stringify(visible.settings), secretsSet: visible.secretsSet };
    });

  return {
    Query: { extensions: list },

    Mutation: withPermission('MANAGE_SITE_CONFIG', {
      async setExtensionEnabled(_, { key, enabled }) {
        if (!EXTENSIONS.some((extension) => extension.key === key)) fail('找不到這個擴充功能');
        await db.prepare('SELECT set_extension_enabled($1, $2)').run(key, enabled);
        return (await list()).find((extension) => extension.key === key);
      },

      async setExtensionSettings(_, { key, settings }) {
        const extension = EXTENSIONS.find((item) => item.key === key) ?? fail('找不到這個擴充功能');
        let changes;
        try {
          changes = JSON.parse(settings);
        } catch {
          fail('設定格式錯誤');
        }
        if (!isObject(changes)) fail('設定格式錯誤');
        for (const [name, value] of Object.entries(changes)) {
          const definition = settingDefinition(extension, name) ?? fail(`「${extension.label}」沒有「${name}」這項設定`);
          if (!isValidSetting(definition, value)) {
            fail(settingsError({ settings: { [name]: definition } }, { [name]: value }));
          }
        }
        // 項目之間的限制（例如預設天數不超過天數上限）要和其他項目目前的值一起檢查
        const current = (await extensionStates(db)).find((state) => state.extension.key === key).settings;
        const problem = settingsError(extension, { ...current, ...changes });
        if (problem) fail(problem);
        // 新的記錄視為啟用，和沒有記錄時一樣
        await db.prepare(`
          INSERT INTO extensions (key, enabled, settings) VALUES ($1, true, $2::jsonb)
          ON CONFLICT (key) DO UPDATE SET settings = extensions.settings || EXCLUDED.settings
        `).run(key, JSON.stringify(changes));
        return (await list()).find((item) => item.key === key);
      },
    }),
  };
}
