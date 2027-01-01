import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const ENV_MODE = process.env.MW36_ENV === 'production' ? 'production' : 'staging';

// Derive 32-byte AES-256-GCM vault key and HMAC session key from server env
// (with deterministic fallback bound to Firebase project/database ID so dev, shared,
// and published Cloud Run URLs all decrypt the same staff password vaults)
let stableProjectSeed = 'mw36-smart-giving';
try {
  const fbCfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(fbCfgPath)) {
    const fbCfg = JSON.parse(fs.readFileSync(fbCfgPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    stableProjectSeed = `${fbCfg.projectId || ''}:${fbCfg.firestoreDatabaseId || ''}`;
  }
} catch {
  // Keep default seed
}

const PRIMARY_FALLBACK_KEY = crypto
  .createHash('sha256')
  .update(`mw36-vault-v2:${stableProjectSeed}`)
  .digest();

const LEGACY_APP_URLS = Array.from(
  new Set(
    [
      process.env.APP_URL || '',
      (process.env.APP_URL || '').replace('://ais-pre-', '://ais-dev-'),
      (process.env.APP_URL || '').replace('://ais-dev-', '://ais-pre-'),
      'local',
    ].filter(Boolean)
  )
);

const LEGACY_FALLBACK_KEYS = LEGACY_APP_URLS.map((u) =>
  crypto.createHash('sha256').update(`mw36-local-dev-vault:${__dirname}:${u}`).digest()
);

const VAULT_KEY = process.env.MW36_VAULT_SECRET
  ? crypto.createHash('sha256').update(process.env.MW36_VAULT_SECRET).digest()
  : PRIMARY_FALLBACK_KEY;

const DECRYPT_KEYS = process.env.MW36_VAULT_SECRET
  ? [VAULT_KEY]
  : [PRIMARY_FALLBACK_KEY, ...LEGACY_FALLBACK_KEYS];

const SESSION_KEY = process.env.MW36_SESSION_SECRET
  ? crypto.createHash('sha256').update(process.env.MW36_SESSION_SECRET).digest()
  : crypto.createHash('sha256').update(`mw36-session-v2:${stableProjectSeed}`).digest();

const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

// ============================================================================
// Crypto Helpers: scrypt, AES-256-GCM, Signed Sessions
// ============================================================================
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
  for (const key of DECRYPT_KEYS) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
      return JSON.parse(decrypted.toString('utf8')) as StaffVaultPayload;
    } catch {
      // Try next compatible key
    }
  }
  throw new Error('Unable to decrypt staff vault');
}

interface SessionPayload {
  staffUid: string;
  username: string;
  role: string;
  sessionEpoch: number;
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

// Create or reset a staff password vault
app.post('/api/staff/vault/create', (req, res) => {
  try {
    const { staffUid, password } = req.body || {};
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

    const vaultCiphertext = encryptVault(payload);
    return res.json({ vaultCiphertext });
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
app.post('/api/staff/vault/activate', (req, res) => {
  try {
    const { staffUid, activationCode, newPassword, vaultCiphertext } = req.body || {};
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

    return res.json({
      vaultCiphertext: encryptVault(nextPayload),
    });
  } catch (err) {
    console.error('vault/activate error:', err);
    return res.status(400).json({ error: 'ไม่สามารถเปิดใช้งานบัญชีได้' });
  }
});

// Verify staff password and issue short-lived signed session token
app.post('/api/staff/vault/verify', (req, res) => {
  try {
    const {
      staffUid,
      username,
      role,
      sessionEpoch,
      password,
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

    const now = Date.now();
    const exp = now + SESSION_TTL_MS;
    const token = signSession({
      staffUid,
      username: String(username || ''),
      role: String(role || ''),
      sessionEpoch: Number(sessionEpoch || 1),
      iat: now,
      exp,
    });

    return res.json({
      token,
      expiresAt: new Date(exp).toISOString(),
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
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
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
