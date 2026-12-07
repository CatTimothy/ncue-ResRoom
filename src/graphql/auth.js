import { fail, gqlError } from '../lib/errors.js';
import { requirePermission, requireUser, withPermission } from '../lib/guards.js';
import { checkPasswordStrength, hashPassword, MAX_PASSWORD_LENGTH, usesDefaultPassword, verifyPassword } from '../lib/password.js';
import { getLimits } from '../lib/limits.js';
import { ALL_PERMISSIONS, normalizePermissions } from '../lib/permissions.js';
import { syncAuth } from '../lib/auth-sync.js';

export const authTypeDefs = /* GraphQL */ `
  enum Permission {
    ${ALL_PERMISSIONS.join('\n    ')}
  }

  type User {
    username: String!
    "公開顯示在這個帳號編輯過的頁面下方；沒有設定時是空字串"
    displayName: String!
    "不公開，只有本人與帳號管理員看得到；用來同時登入留言系統（Artalk）。沒有設定時是空字串"
    email: String!
    permissions: [Permission!]!
    "密碼是公開的預設密碼（src/lib/password.js 的 DEFAULT_USER），應該立刻更改"
    usesDefaultPassword: Boolean!
    "停用的帳號不能登入"
    disabled: Boolean!
  }

  extend type Query {
    "目前登入的使用者，未登入時為 null"
    me: User
    "需要 MANAGE_USERS"
    users: [User!]!
  }

  extend type Mutation {
    login(username: String!, password: String!): User!
    logout: Boolean!
    "更改自己的密碼並登出所有裝置，目前的裝置會換一個新的登入狀態"
    changePassword(currentPassword: String!, newPassword: String!): Boolean!
    "需要 MANAGE_USERS。帳號已存在時會失敗，不會覆蓋"
    createUser(username: String!, password: String!, permissions: [Permission!]!, displayName: String = "", email: String = ""): User!
    "更改顯示名稱（最多 50 字元，空字串表示不顯示）。沒有指定 username 時改自己的；改別人的需要 MANAGE_USERS"
    setDisplayName(displayName: String!, username: String): User!
    "更改 Email（空字串表示清除）。沒有指定 username 時改自己的；改別人的需要 MANAGE_USERS"
    setEmail(email: String!, username: String): User!
    "需要 MANAGE_USERS，替別人設定新密碼（忘記密碼時），對方會被登出。自己的密碼用 changePassword 改"
    setUserPassword(username: String!, password: String!): User!
    "需要 MANAGE_USERS，不能變更自己的權限，所以至少會留下一位可以管理帳號的人"
    setUserPermissions(username: String!, permissions: [Permission!]!): User!
    "需要 MANAGE_USERS，不能刪除自己。對方會立刻被登出；對方編輯過的頁面保留，但不再顯示編輯者"
    deleteUser(username: String!): Boolean!
    "需要 MANAGE_USERS，不能停用自己。停用時對方會立刻被登出；資料與權限保留，可以再啟用"
    setUserDisabled(username: String!, disabled: Boolean!): User!
  }
`;


export function createAuthResolvers({ db, sessions }) {
  const attempts = new Map();

  /** 累計一次登入嘗試，超過限制時丟出錯誤，說明還要等幾分鐘；次數與時間由網站設定決定（limits.loginMaxAttempts、loginWindowMinutes） */
  async function recordAttempt(key) {
    const { loginMaxAttempts, loginWindowMinutes } = await getLimits(db);
    const windowMs = loginWindowMinutes * 60 * 1000;
    const now = Date.now();
    if (attempts.size > 10000) {
      for (const [k, entry] of attempts) if (entry.resetAt <= now) attempts.delete(k);
    }
    const entry = attempts.get(key);
    if (!entry || entry.resetAt <= now) {
      attempts.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }
    entry.count += 1;
    if (entry.count <= loginMaxAttempts) return;
    const minutes = Math.ceil((entry.resetAt - now) / 60000);
    throw gqlError(`${loginWindowMinutes} 分鐘內嘗試超過 ${loginMaxAttempts} 次，請 ${minutes} 分鐘後再試`, 'TOO_MANY_REQUESTS');
  }

  /** 改顯示名稱或 Email（column），通知擴充功能（例如一起改留言系統的帳號） */
  async function updateProfile(context, username, column, value) {
    const previous = await db.prepare('SELECT * FROM users WHERE username = $1').get(username) ?? fail(`找不到帳號「${username}」`);
    const user = await db.prepare(`UPDATE users SET ${column} = $2 WHERE username = $1 RETURNING *`).get(username, value)
      ?? fail(`找不到帳號「${username}」`);
    await syncAuth(db, context, { type: 'profileChange', user, previous });
    return user;
  }

  return {
    User: {
      usesDefaultPassword: (user) => usesDefaultPassword(user.passwordHash),
    },

    Query: {
      me(_, __, context) {
        // 把登入時擴充功能取得的登入狀態（例如留言系統的權杖）交還給網站，重新整理頁面或開新分頁時保持同步
        if (context.user) context.authSync ??= { notes: [], sessions: context.extensionSessions ?? {} };
        return context.user;
      },
      users(_, __, context) {
        requirePermission(context, 'MANAGE_USERS');
        return db.prepare('SELECT * FROM users ORDER BY username').all();
      },
    },

    Mutation: {
      async login(_, { username, password }, context) {
        // 網站在反向代理後面時用訪客真正的 IP（TRUST_PROXY），否則所有人會共用同一個限制
        const key = `${context.req.clientIp ?? context.req.socket.remoteAddress}:${username}`;
        await recordAttempt(key);

        const user = await db.prepare('SELECT * FROM users WHERE username = $1').get(username);
        let valid = false;
        if (password.length <= MAX_PASSWORD_LENGTH) {
          // 帳號不存在時同樣計算雜湊，避免從回應時間判斷帳號是否存在
          if (user) valid = await verifyPassword(password, user.passwordHash);
          else await hashPassword(password);
        }
        if (!valid) throw gqlError('帳號或密碼錯誤', 'BAD_CREDENTIALS');
        // 密碼正確才說明帳號已停用，不透露帳號是否存在
        if (user.disabled) throw gqlError('這個帳號已停用，請聯絡管理員', 'ACCOUNT_DISABLED');

        attempts.delete(key);
        const tokenHash = await sessions.start(user.username, context.res);
        if (await usesDefaultPassword(user.passwordHash)) console.warn(`警告：帳號 ${user.username} 以預設密碼登入，請立刻更改密碼。`);
        const sync = await syncAuth(db, context, { type: 'login', user, password });
        await sessions.saveExtensionSessions(tokenHash, sync.sessions);
        return user;
      },

      async logout(_, __, context) {
        await sessions.end(context.tokenHash, context.res);
        return true;
      },

      async changePassword(_, { currentPassword, newPassword }, context) {
        const { username, passwordHash } = requireUser(context);
        checkPasswordStrength(newPassword);

        // 登入狀態被盜用時，也不能用這裡無限次猜測密碼
        const key = `change-password:${username}`;
        await recordAttempt(key);
        const valid = currentPassword.length <= MAX_PASSWORD_LENGTH && await verifyPassword(currentPassword, passwordHash);
        if (!valid) fail('目前的密碼不正確');
        attempts.delete(key);

        await db.prepare(`
          WITH updated AS (
            UPDATE users SET password_hash = $2 WHERE username = $1 RETURNING username
          )
          DELETE FROM sessions WHERE username IN (SELECT username FROM updated)
        `).run(username, await hashPassword(newPassword));
        // 權杖可能就是被盜用才要改密碼，所以目前的裝置也要換新的
        const tokenHash = await sessions.start(username, context.res);
        const sync = await syncAuth(db, context, { type: 'passwordChange', user: context.user, password: newPassword });
        await sessions.saveExtensionSessions(tokenHash, sync.sessions);
        return true;
      },

      async setDisplayName(_, { displayName, username }, context) {
        const own = requireUser(context).username;
        if (username != null && username !== own) requirePermission(context, 'MANAGE_USERS');
        return updateProfile(context, username ?? own, 'display_name', displayName);
      },

      async setEmail(_, { email, username }, context) {
        const own = requireUser(context).username;
        if (username != null && username !== own) requirePermission(context, 'MANAGE_USERS');
        return updateProfile(context, username ?? own, 'email', email.trim());
      },

      ...withPermission('MANAGE_USERS', {
        async createUser(_, { username, password, permissions, displayName, email }, context) {
          checkPasswordStrength(password);
          const user = await db.prepare(`
            INSERT INTO users (username, password_hash, permissions, display_name, email) VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (username) DO NOTHING
            RETURNING *
          `).get(username, await hashPassword(password), normalizePermissions(permissions), displayName ?? '', (email ?? '').trim());
          if (!user) fail(`帳號「${username}」已經存在`);
          await syncAuth(db, context, { type: 'userCreate', user, password });
          return user;
        },

        async setUserPassword(_, { username, password }, context) {
          if (username === context.user.username) fail('請用「更改密碼」改自己的密碼');
          checkPasswordStrength(password);
          const user = await db.prepare(`
            WITH updated AS (
              UPDATE users SET password_hash = $2 WHERE username = $1 RETURNING *
            ), signed_out AS (
              DELETE FROM sessions WHERE username IN (SELECT username FROM updated)
            )
            SELECT * FROM updated
          `).get(username, await hashPassword(password)) ?? fail(`找不到帳號「${username}」`);
          await syncAuth(db, context, { type: 'passwordReset', user, password });
          return user;
        },

        async setUserPermissions(_, { username, permissions }, context) {
          if (username === context.user.username) fail('不能變更自己的權限');
          // 鎖住操作者：兩個人同時移除對方的帳號管理權限時，只有一個會成功，不會變成沒有人能管理帳號
          const user = await db.prepare(`
            UPDATE users SET permissions = $2 WHERE username = $1 AND EXISTS (
              SELECT 1 FROM users WHERE username = $3 AND 'MANAGE_USERS' = ANY (permissions) AND NOT disabled FOR SHARE
            )
            RETURNING *
          `).get(username, normalizePermissions(permissions), context.user.username);
          return user ?? fail(`找不到帳號「${username}」`);
        },

        async deleteUser(_, { username }, context) {
          if (username === context.user.username) fail('不能刪除自己的帳號');
          // 和 setUserPermissions 一樣鎖住操作者：兩個人同時刪除對方時，只有一個會成功
          const { changes } = await db.prepare(`
            DELETE FROM users WHERE username = $1 AND EXISTS (
              SELECT 1 FROM users WHERE username = $2 AND 'MANAGE_USERS' = ANY (permissions) AND NOT disabled FOR SHARE
            )
          `).run(username, context.user.username);
          return changes > 0 || fail(`找不到帳號「${username}」`);
        },

        async setUserDisabled(_, { username, disabled }, context) {
          if (username === context.user.username) fail('不能停用自己的帳號');
          // 和 setUserPermissions 一樣鎖住操作者：兩個人同時停用對方時，只有一個會成功
          const user = await db.prepare(`
            WITH updated AS (
              UPDATE users SET disabled = $2 WHERE username = $1 AND EXISTS (
                SELECT 1 FROM users WHERE username = $3 AND 'MANAGE_USERS' = ANY (permissions) AND NOT disabled FOR SHARE
              )
              RETURNING *
            ), signed_out AS (
              DELETE FROM sessions WHERE $2 AND username IN (SELECT username FROM updated)
            )
            SELECT * FROM updated
          `).get(username, disabled, context.user.username);
          return user ?? fail(`找不到帳號「${username}」`);
        },
      }),
    },
  };
}
