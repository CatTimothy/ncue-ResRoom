import { snakeizeKeys } from '../db/index.js';
import { fail } from '../lib/errors.js';
import { withPermission } from '../lib/guards.js';
import { getLimits, LIMIT_KEYS, LIMITS, limitsError, normalizeLimits } from '../lib/limits.js';

const describe = (key) => {
  const { label, unit, min, max, unlimited } = LIMITS[key];
  return `"${label}（${min} 到 ${max}${unit ? ` ${unit}` : ''}${unlimited ? '；0 表示不限' : ''}）"`;
};

/** web/src/shared/limits.js 的每一項 */
const limitsTypeDefs = `
  "網站設定裡可以調整的數值"
  type SiteLimits {
    ${LIMIT_KEYS.map((key) => `${describe(key)}\n    ${key}: Int!`).join('\n    ')}
  }

  "沒有提供的項目維持原本的值"
  input SiteLimitsInput {
    ${LIMIT_KEYS.map((key) => `${key}: Int`).join('\n    ')}
  }
`;

export const siteConfigTypeDefs = /* GraphQL */ `
  "頁尾列出的老師"
  type Teacher {
    name: String!
    email: String!
    "可留空"
    extension: String!
  }

  input TeacherInput {
    name: String!
    email: String!
    extension: String!
  }

  "訪客沒有自己選擇時使用的主題；SYSTEM 依訪客裝置的設定"
  enum ThemeMode {
    SYSTEM
    LIGHT
    DARK
  }

  "內容可以怎麼使用，寫在 robots.txt 的 Content-Signal；UNSET 表示不表態"
  enum ContentSignal {
    UNSET
    YES
    NO
  }

  "主題顏色，格式為 #rrggbb；null 表示使用網站內建的顏色"
  type ThemeColors {
    background: String
    surface: String
    text: String
    primary: String
    accent: String
  }

  input ThemeColorsInput {
    background: String
    surface: String
    text: String
    primary: String
    accent: String
  }

  "全站共用的設定。圖片網址是 null 時使用網站內建的圖片"
  type SiteConfig {
    "瀏覽器分頁的標題"
    siteTitle: String!
    "頁首標誌旁的名稱；可留空"
    logoText: String!
    faviconUrl: String
    logoUrl: String
    "首頁主視覺的圖片"
    campusUrl: String
    campusAlt: String!
    "首頁標題上方的小字；可留空"
    heroPrefix: String!
    heroTitle: String!
    "首頁標題下方的文字；可留空"
    heroText: String!
    footerTitle: String!
    phone: String!
    "電話後面的文字，例如分機；可留空"
    extension: String!
    "開放時間；可留空"
    hours: String!
    teachers: [Teacher!]!
    defaultTheme: ThemeMode!
    lightTheme: ThemeColors!
    darkTheme: ThemeColors!
    "建立搜尋索引、顯示搜尋結果"
    signalSearch: ContentSignal!
    "AI 回答問題時引用"
    signalAiInput: ContentSignal!
    "訓練或微調 AI 模型"
    signalAiTrain: ContentSignal!
    "提供 /llms.txt 與 /llms-full.txt"
    serveLlmsTxt: Boolean!
    "在 robots.txt 阻擋 AI 爬蟲"
    blockAiCrawlers: Boolean!
    "上傳照片時去除 EXIF 等中繼資料（拍攝地點、裝置資訊），轉檔下載時也不保留"
    stripExif: Boolean!
    limits: SiteLimits!
  }

  "欄位同 SiteConfig；圖片網址要用 uploadContentImage 取得"
  input SiteConfigInput {
    siteTitle: String!
    logoText: String!
    faviconUrl: String
    logoUrl: String
    campusUrl: String
    campusAlt: String!
    heroPrefix: String!
    heroTitle: String!
    heroText: String!
    footerTitle: String!
    phone: String!
    extension: String!
    hours: String!
    teachers: [TeacherInput!]!
    defaultTheme: ThemeMode!
    lightTheme: ThemeColorsInput!
    darkTheme: ThemeColorsInput!
    signalSearch: ContentSignal!
    signalAiInput: ContentSignal!
    signalAiTrain: ContentSignal!
    serveLlmsTxt: Boolean!
    blockAiCrawlers: Boolean!
    stripExif: Boolean! = false
    limits: SiteLimitsInput
  }
${limitsTypeDefs}

  extend type Query {
    siteConfig: SiteConfig!
  }

  extend type Mutation {
    "整份取代；格式由資料庫檢查"
    saveSiteConfig(input: SiteConfigInput!): SiteConfig!
  }
`;

/** 直接寫入的欄位；teachers 與主題顏色需要先整理，另外處理 */
const COLUMNS = [
  'site_title', 'logo_text', 'favicon_url', 'logo_url', 'campus_url', 'campus_alt',
  'hero_prefix', 'hero_title', 'hero_text', 'footer_title', 'phone', 'extension', 'hours', 'default_theme',
  'signal_search', 'signal_ai_input', 'signal_ai_train', 'serve_llms_txt', 'block_ai_crawlers', 'strip_exif',
];

// 整份設定以 JSON 傳入，由資料庫轉成資料列；文字欄位的頭尾空白由 trim_columns 觸發程序去除
const SAVE = `
  UPDATE site_config c SET
    ${COLUMNS.map((column) => `${column} = r.${column}`).join(',\n    ')},
    teachers = (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'name', trim_text(t.item ->> 'name'),
        'email', trim_text(t.item ->> 'email'),
        'extension', trim_text(t.item ->> 'extension')
      ) ORDER BY t.n), '[]')
      FROM jsonb_array_elements(r.teachers) WITH ORDINALITY AS t (item, n)
    ),
    light_theme = jsonb_strip_nulls($1::jsonb -> 'light_theme'),
    dark_theme = jsonb_strip_nulls($1::jsonb -> 'dark_theme'),
    limits = $2::jsonb
  FROM jsonb_populate_record(NULL::site_config, $1::jsonb - 'light_theme' - 'dark_theme') AS r
  RETURNING c.*
`;

/** 這些數值改變時，照片的壓縮版要重新產生 */
const DISPLAY_LIMITS = ['displayMaxSide', 'displayQuality'];

export function createSiteConfigResolvers({ db, storage }) {
  return {
    Query: {
      siteConfig: () => db.prepare('SELECT * FROM site_config').get(),
    },

    Mutation: withPermission('MANAGE_SITE_CONFIG', {
      async saveSiteConfig(_, { input: { limits: changes, ...input } }) {
        const current = await getLimits(db);
        const limits = { ...current };
        for (const [key, value] of Object.entries(changes ?? {})) if (value != null) limits[key] = value;
        const problem = limitsError(limits);
        if (problem) fail(problem);
        const saved = await db.prepare(SAVE).get(JSON.stringify(snakeizeKeys(input)), JSON.stringify(limits));
        if (DISPLAY_LIMITS.some((key) => limits[key] !== current[key])) await storage.clearDisplays();
        return saved;
      },
    }),

    SiteConfig: {
      limits: (config) => normalizeLimits(config.limits),
    },
  };
}
