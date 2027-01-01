export interface VaultCreateResponse {
  vaultCiphertext: string;
}

export interface VaultVerifyResponse {
  token: string;
  expiresAt: string;
}

export interface ServerConfigResponse {
  environment: 'staging' | 'production';
  hasBootstrapPasscode: boolean;
  sessionTtlMinutes: number;
}

async function apiPost<T>(url: string, body: unknown, token?: string): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์') as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export async function fetchServerConfig(): Promise<ServerConfigResponse> {
  const res = await fetch('/api/config');
  if (!res.ok) {
    return { environment: 'staging', hasBootstrapPasscode: false, sessionTtlMinutes: 240 };
  }
  return res.json();
}

export function createStaffVault(params: {
  staffUid: string;
  username: string;
  password: string;
}): Promise<VaultCreateResponse> {
  return apiPost<VaultCreateResponse>('/api/staff/vault/create', params);
}

export function createPendingStaffVault(staffUid: string): Promise<{
  vaultCiphertext: string;
  activationCode: string;
}> {
  return apiPost('/api/staff/vault/pending', { staffUid });
}

export function activateStaffVault(params: {
  staffUid: string;
  username: string;
  activationCode: string;
  newPassword: string;
  vaultCiphertext: string;
}): Promise<VaultCreateResponse> {
  return apiPost<VaultCreateResponse>('/api/staff/vault/activate', params);
}

export function verifyStaffLogin(params: {
  staffUid: string;
  username: string;
  role: string;
  sessionEpoch: number;
  password: string;
  vaultCiphertext: string;
}): Promise<VaultVerifyResponse> {
  return apiPost<VaultVerifyResponse>('/api/staff/vault/verify', params);
}

export function verifyStaffSessionToken(token: string): Promise<{
  valid: boolean;
  session?: {
    staffUid: string;
    username: string;
    role: string;
    sessionEpoch: number;
    exp: number;
  };
}> {
  return apiPost('/api/staff/session/verify', {}, token);
}
