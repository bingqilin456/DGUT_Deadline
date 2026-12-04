import Store from 'electron-store';
import { safeStorage } from 'electron';
import type { LoginCredentials } from '../browser/login-form.js';

interface SecretSchema {
  payload?: string;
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
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('系统凭证加密不可用，已拒绝保存账号密码');
    }
    const encrypted = safeStorage.encryptString(JSON.stringify({ username, password: credentials.password }));
    this.store.set('payload', encrypted.toString('base64'));
  }

  load(): LoginCredentials | null {
    const payload = this.store.get('payload');
    if (!payload) return null;
    try {
      const raw = safeStorage.decryptString(Buffer.from(payload, 'base64'));
      const parsed = JSON.parse(raw) as Partial<LoginCredentials>;
      if (typeof parsed.username !== 'string' || typeof parsed.password !== 'string') return null;
      return { username: parsed.username, password: parsed.password };
    } catch {
      return null;
    }
  }

  clear(): void {
    this.store.delete('payload');
  }
}
