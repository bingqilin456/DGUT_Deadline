import Store from 'electron-store';
import { safeStorage } from 'electron';
import type { LoginCredentials } from '../browser/login-form.js';

interface SecretSchema {
  payload?: string;
}

interface SecretPayload {
  username: string;
  password: string;
  ulearningAuthToken?: string;
}

/** 本机凭证保险箱：只保存 Electron safeStorage 加密后的字符串。 */
export class CredentialVault {
  private readonly store: Store<SecretSchema>;

  constructor(cwd?: string) {
    this.store = new Store<SecretSchema>({
      name: 'dgut-deadline-secrets',
      defaults: {},
      ...(cwd ? { cwd } : {}),
    });
  }

  hasCredentials(): boolean {
    return typeof this.store.get('payload') === 'string';
  }

  save(credentials: LoginCredentials): void {
    const username = credentials.username.trim();
    if (!username || !credentials.password) throw new Error('账号和密码不能为空');
    const current = this.readPayload();
    // 同一账号且密码未变才保留票据；换账号或改密码必须重新换票，避免串号。
    const ulearningAuthToken =
      current?.username === username && current.password === credentials.password
        ? current.ulearningAuthToken
        : undefined;
    this.writePayload({ username, password: credentials.password, ulearningAuthToken });
  }

  load(): LoginCredentials | null {
    const payload = this.readPayload();
    if (!payload) return null;
    return { username: payload.username, password: payload.password };
  }

  /** 读取后台登录得到的优学院票据；票据始终只存在于加密载荷中。 */
  loadUlearningToken(): string | null {
    return this.readPayload()?.ulearningAuthToken ?? null;
  }

  saveUlearningToken(token: string): void {
    const normalized = token.trim();
    if (!normalized || normalized.length > 8192) throw new Error('优学院登录票据格式无效');
    const current = this.readPayload();
    if (!current) throw new Error('请先保存统一认证账号密码');
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('系统凭证加密不可用，已拒绝保存优学院登录票据');
    }
    this.writePayload({ ...current, ulearningAuthToken: normalized });
  }

  clearUlearningToken(): void {
    const current = this.readPayload();
    if (!current) return;
    this.writePayload({
      username: current.username,
      password: current.password,
    });
  }

  clear(): void {
    this.store.delete('payload');
  }

  private readPayload(): SecretPayload | null {
    const payload = this.store.get('payload');
    if (!payload) return null;
    try {
      const raw = safeStorage.decryptString(Buffer.from(payload, 'base64'));
      const parsed = JSON.parse(raw) as Partial<SecretPayload>;
      if (typeof parsed.username !== 'string' || typeof parsed.password !== 'string') return null;
      return {
        username: parsed.username,
        password: parsed.password,
        ...(typeof parsed.ulearningAuthToken === 'string'
          ? { ulearningAuthToken: parsed.ulearningAuthToken }
          : {}),
      };
    } catch {
      return null;
    }
  }

  private writePayload(payload: SecretPayload): void {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('系统凭证加密不可用，已拒绝保存登录信息');
    }
    const encrypted = safeStorage.encryptString(JSON.stringify(payload));
    this.store.set('payload', encrypted.toString('base64'));
  }
}
