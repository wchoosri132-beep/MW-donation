import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const ENV_MODE = process.env.MW36_ENV === 'production' ? 'production' : 'staging';

// Derive 32-byte AES-256-GCM vault key and HMAC session key from server env
// (with deterministic process fallback for local dev preview when env vars are unset)
const fallbackSeed = crypto
  .createHash('sha256')
  .update(`mw36-local-dev-vault:${__dirname}:${process.env.APP_URL || 'local'}`)
  .digest();

const VAULT_KEY = process.env.MW36_VAULT_SECRET
  ? crypto.createHash('sha256').update(process.env.MW36_VAULT_SECRET).digest()
  : fallbackSeed;

const SESSION_KEY = process.env.MW36_SESSION_SECRET
  ? crypto.createHash('sha256').update(process.env.MW36_SESSION_SECRET).digest()
  : crypto.randomBytes(32);

const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

// ============================================================================
// Crypto Helpers: scrypt, AES-256-GCM, RFC-6238 TOTP (Base32), Signed Sessions
// ============================================================================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str: string): Buffer {
  const cleaned = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

function computeTotp(secretBase32: string, stepOffset = 0): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1000000;
  return String(code).padStart(6, '0');
}

function verifyTotp(secretBase32: string, token: string): boolean {
  const cleaned = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) return false;
  const inputBuf = Buffer.from(cleaned);
  for (const offset of [-1, 0, 1]) {
    const expected = Buffer.from(computeTotp(secretBase32, offset));
    if (crypto.timingSafeEqual(inputBuf, expected)) {
      return true;
    }
  }
  return false;
}

function hashSecret(secret: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, actualSalt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: actualSalt, hash: derived.toString('hex') };
}

function verifySecret(secret: string, salt: string, expectedHex: string): boolean {
  const derived = crypto.scryptSync(secret, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

interface StaffVaultPayload {
  v: 1;
  staffUid: string;
  passwordSalt?: string;
  passwordHash?: string;
  activationSalt?: string;
  activationHash?: string;
  totpSecret?: string;
  recoveryHashes?: Array<{ salt: string; hash: string }>;
}

function encryptVault(payload: StaffVaultPayload): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function decryptVault(ciphertext: string): StaffVaultPayload {
  const raw = Buffer.from(ciphertext, 'base64');
  if (raw.length < 29) throw new Error('Invalid vault payload');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const data = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', VAULT_KEY, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8')) as StaffVaultPayload;
}

interface SessionPayload {
  staffUid: string;
  username: string;
  role: string;
  sessionEpoch: number;
  mfaVerified: boolean;
  iat: number;
  exp: number;
}

function signSession(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_KEY).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySession(token: string): SessionPayload | null {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_KEY).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function generateRecoveryCodes(): { plain: string[]; hashed: Array<{ salt: string; hash: string }> } {
  const plain: string[] = [];
  const hashed: Array<{ salt: string; hash: string }> = [];
  for (let i = 0; i < 6; i++) {
    const code = `${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    plain.push(code);
    hashed.push(hashSecret(code));
  }
  return { plain, hashed };
}

// ============================================================================
// Express App & API Routes
// ============================================================================
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    environment: ENV_MODE,
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/config', (_req, res) => {
  res.json({
    environment: ENV_MODE,
    hasBootstrapPasscode: Boolean(process.env.MW36_BOOTSTRAP_DIRECTOR_PASSCODE?.trim()),
    sessionTtlMinutes: Math.round(SESSION_TTL_MS / 60000),
  });
});

// Create or reset a staff password vault (optionally with TOTP MFA setup)
app.post('/api/staff/vault/create', async (req, res) => {
  try {
    const { staffUid, username, password, enableMfa } = req.body || {};
    if (typeof staffUid !== 'string' || !/^[a-zA-Z0-9_-]{2,64}$/.test(staffUid)) {
      return res.status(400).json({ error: 'รหัสผู้ใช้ไม่ถูกต้อง' });
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'รหัสผ่านต้องมี 8–128 ตัวอักษร' });
    }

    const { salt, hash } = hashSecret(password);
    const payload: StaffVaultPayload = {
      v: 1,
      staffUid,
      passwordSalt: salt,
      passwordHash: hash,
    };

    let totpSecret: string | undefined;
    let otpauthUri: string | undefined;
    let totpQrDataUrl: string | undefined;
    let recoveryCodes: string[] | undefined;

    if (enableMfa) {
      totpSecret = generateTotpSecret();
      const label = encodeURIComponent(`MW36 Mae Wang:${String(username || staffUid)}`);
      otpauthUri = `otpauth://totp/${label}?secret=${totpSecret}&issuer=MW36%20Mae%20Wang&digits=6&period=30`;
      totpQrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 220, margin: 2 });
      const rec = generateRecoveryCodes();
      recoveryCodes = rec.plain;
      payload.totpSecret = totpSecret;
      payload.recoveryHashes = rec.hashed;
    }

    const vaultCiphertext = encryptVault(payload);
    return res.json({
      vaultCiphertext,
      totpSecret,
      otpauthUri,
      totpQrDataUrl,
      recoveryCodes,
    });
  } catch (err) {
    console.error('vault/create error:', err);
    return res.status(500).json({ error: 'ไม่สามารถสร้างข้อมูลเข้ารหัสได้' });
  }
});

// Create a pending-activation vault (for imported MW36-users.json accounts without passwords)
app.post('/api/staff/vault/pending', (req, res) => {
  try {
    const { staffUid } = req.body || {};
    if (typeof staffUid !== 'string' || !/^[a-zA-Z0-9_-]{2,64}$/.test(staffUid)) {
      return res.status(400).json({ error: 'รหัสผู้ใช้ไม่ถูกต้อง' });
    }
    const activationCode = `MW36-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const { salt, hash } = hashSecret(activationCode);
    const vaultCiphertext = encryptVault({
      v: 1,
      staffUid,
      activationSalt: salt,
      activationHash: hash,
    });
    return res.json({ vaultCiphertext, activationCode });
  } catch (err) {
    console.error('vault/pending error:', err);
    return res.status(500).json({ error: 'ไม่สามารถสร้างรหัสเปิดใช้งานบัญชีได้' });
  }
});

// Activate a pending account using one-time activation code and set a new password
app.post('/api/staff/vault/activate', async (req, res) => {
  try {
    const { staffUid, username, activationCode, newPassword, vaultCiphertext, enableMfa } = req.body || {};
    if (typeof vaultCiphertext !== 'string' || typeof activationCode !== 'string') {
      return res.status(400).json({ error: 'ข้อมูลเปิดใช้งานไม่ครบถ้วน' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({ error: 'รหัสผ่านใหม่ต้องมี 8–128 ตัวอักษร' });
    }
    const existing = decryptVault(vaultCiphertext);
    if (existing.staffUid !== staffUid || !existing.activationSalt || !existing.activationHash) {
      return res.status(400).json({ error: 'บัญชีนี้ไม่ได้อยู่ในสถานะรอเปิดใช้งาน' });
    }
    const ok = verifySecret(activationCode.trim().toUpperCase(), existing.activationSalt, existing.activationHash);
    if (!ok) {
      return res.status(401).json({ error: 'รหัสเปิดใช้งานไม่ถูกต้อง' });
    }

    const { salt, hash } = hashSecret(newPassword);
    const nextPayload: StaffVaultPayload = {
      v: 1,
      staffUid,
      passwordSalt: salt,
      passwordHash: hash,
    };

    let totpSecret: string | undefined;
    let otpauthUri: string | undefined;
    let totpQrDataUrl: string | undefined;
    let recoveryCodes: string[] | undefined;

    if (enableMfa) {
      totpSecret = generateTotpSecret();
      const label = encodeURIComponent(`MW36 Mae Wang:${String(username || staffUid)}`);
      otpauthUri = `otpauth://totp/${label}?secret=${totpSecret}&issuer=MW36%20Mae%20Wang&digits=6&period=30`;
      totpQrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 220, margin: 2 });
      const rec = generateRecoveryCodes();
      recoveryCodes = rec.plain;
      nextPayload.totpSecret = totpSecret;
      nextPayload.recoveryHashes = rec.hashed;
    }

    return res.json({
      vaultCiphertext: encryptVault(nextPayload),
      totpSecret,
      otpauthUri,
      totpQrDataUrl,
      recoveryCodes,
    });
  } catch (err) {
    console.error('vault/activate error:', err);
    return res.status(400).json({ error: 'ไม่สามารถเปิดใช้งานบัญชีได้' });
  }
});

// Enable or reset TOTP MFA on an existing vault (preserves password hash)
app.post('/api/staff/vault/mfa-setup', async (req, res) => {
  try {
    const { staffUid, username, vaultCiphertext } = req.body || {};
    if (typeof vaultCiphertext !== 'string' || typeof staffUid !== 'string') {
      return res.status(400).json({ error: 'ข้อมูลไม่ครบถ้วน' });
    }
    const existing = decryptVault(vaultCiphertext);
    if (existing.staffUid !== staffUid) {
      return res.status(403).json({ error: 'ข้อมูลผู้ใช้ไม่ตรงกัน' });
    }
    const totpSecret = generateTotpSecret();
    const label = encodeURIComponent(`MW36 Mae Wang:${String(username || staffUid)}`);
    const otpauthUri = `otpauth://totp/${label}?secret=${totpSecret}&issuer=MW36%20Mae%20Wang&digits=6&period=30`;
    const totpQrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 220, margin: 2 });
    const rec = generateRecoveryCodes();

    const updatedVault = encryptVault({
      ...existing,
      totpSecret,
      recoveryHashes: rec.hashed,
    });

    return res.json({
      vaultCiphertext: updatedVault,
      totpSecret,
      otpauthUri,
      totpQrDataUrl,
      recoveryCodes: rec.plain,
    });
  } catch (err) {
    console.error('vault/mfa-setup error:', err);
    return res.status(400).json({ error: 'ไม่สามารถตั้งค่า MFA ได้' });
  }
});

// Verify staff password + TOTP MFA and issue short-lived signed session token
app.post('/api/staff/vault/verify', (req, res) => {
  try {
    const {
      staffUid,
      username,
      role,
      sessionEpoch,
      password,
      totpCode,
      mfaEnabled,
      vaultCiphertext,
    } = req.body || {};

    if (typeof vaultCiphertext !== 'string' || typeof password !== 'string' || typeof staffUid !== 'string') {
      return res.status(400).json({ error: 'กรุณากรอกข้อมูลเข้าสู่ระบบให้ครบถ้วน' });
    }

    const vault = decryptVault(vaultCiphertext);
    if (vault.staffUid !== staffUid || !vault.passwordSalt || !vault.passwordHash) {
      return res.status(401).json({ error: 'บัญชีนี้ยังไม่พร้อมใช้งานหรือรหัสผ่านไม่ถูกต้อง' });
    }

    const passwordOk = verifySecret(password, vault.passwordSalt, vault.passwordHash);
    if (!passwordOk) {
      return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
    }

    let updatedVaultCiphertext: string | undefined;
    let mfaVerified = false;

    if (mfaEnabled && vault.totpSecret) {
      if (!totpCode || typeof totpCode !== 'string' || !totpCode.trim()) {
        return res.status(401).json({ error: 'กรุณากรอกรหัสยืนยัน 2 ขั้น (MFA 6 หลัก หรือรหัสกู้คืน)', requireMfa: true });
      }
      const trimmed = totpCode.trim().toUpperCase();
      if (verifyTotp(vault.totpSecret, trimmed)) {
        mfaVerified = true;
      } else if (vault.recoveryHashes?.length) {
        const idx = vault.recoveryHashes.findIndex((rc) => verifySecret(trimmed, rc.salt, rc.hash));
        if (idx >= 0) {
          mfaVerified = true;
          const remaining = vault.recoveryHashes.filter((_, i) => i !== idx);
          updatedVaultCiphertext = encryptVault({ ...vault, recoveryHashes: remaining });
        }
      }
      if (!mfaVerified) {
        return res.status(401).json({ error: 'รหัส MFA หรือรหัสกู้คืนไม่ถูกต้อง', requireMfa: true });
      }
    }

    const now = Date.now();
    const exp = now + SESSION_TTL_MS;
    const token = signSession({
      staffUid,
      username: String(username || ''),
      role: String(role || ''),
      sessionEpoch: Number(sessionEpoch || 1),
      mfaVerified,
      iat: now,
      exp,
    });

    return res.json({
      token,
      expiresAt: new Date(exp).toISOString(),
      mfaVerified,
      updatedVaultCiphertext,
    });
  } catch (err) {
    console.error('vault/verify error:', err);
    return res.status(401).json({ error: 'ไม่สามารถยืนยันตัวตนได้' });
  }
});

// Verify active session token
app.post('/api/staff/session/verify', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const payload = verifySession(token);
  if (!payload) {
    return res.status(401).json({ valid: false, error: 'เซสชันหมดอายุหรือไม่ถูกต้อง' });
  }
  return res.json({ valid: true, session: payload });
});

// ============================================================================
// Vite Dev Middleware / Production Static Serving
// ============================================================================
async function start() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MW36 Smart Giving server running on http://0.0.0.0:${PORT} (${ENV_MODE})`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
