import React, { useMemo, useState } from 'react';
import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  ShieldCheck,
  LogIn,
  LogOut,
  KeyRound,
  UserCheck,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Mail,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { ROLE_ALLOWLIST, ROLE_LABELS, SYSTEM_OWNER_EMAIL } from '../lib/domain';
import {
  activatePendingAccount,
  createOrBootstrapStaffUser,
  loginStaffMember,
} from '../lib/firestoreRepo';
import { Modal } from './Modal';
import type { StaffRole, StaffSession, StaffUser } from '../types';

interface StaffAuthPanelProps {
  firebaseUser: FirebaseUser | null;
  isDirectorGoogleAuthorized: boolean;
  checkingDirectorAuth: boolean;
  staffUsers: StaffUser[];
  activeRolePrompt: StaffRole | null;
  onSelectRolePrompt: (role: StaffRole | null) => void;
  onStaffLoggedIn: (session: StaffSession) => void;
  onStaffUsersChanged: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  onCloseTeamMode: () => void;
}

export function StaffAuthPanel({
  firebaseUser,
  isDirectorGoogleAuthorized,
  checkingDirectorAuth,
  staffUsers,
  activeRolePrompt,
  onSelectRolePrompt,
  onStaffLoggedIn,
  onStaffUsersChanged,
  onToast,
  onCloseTeamMode,
}: StaffAuthPanelProps) {
  const [signingInGoogle, setSigningInGoogle] = useState(false);

  // Role login modal state
  const [selectedUid, setSelectedUid] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  // First-time Director Bootstrap modal (only when staffUsers is empty)
  const [bootstrapOpen, setBootstrapOpen] = useState(false);
  const [bootName, setBootName] = useState('ผู้อำนวยการโรงพยาบาล');
  const [bootPw, setBootPw] = useState('');
  const [bootPw2, setBootPw2] = useState('');
  const [bootBusy, setBootBusy] = useState(false);
  const [bootCreatedName, setBootCreatedName] = useState<string | null>(null);

  // Pending Account Activation modal (for imported MW36-users.json users)
  const [activateOpen, setActivateOpen] = useState(false);
  const [actUid, setActUid] = useState('');
  const [actCode, setActCode] = useState('');
  const [actPw, setActPw] = useState('');
  const [actPw2, setActPw2] = useState('');
  const [actBusy, setActBusy] = useState(false);
  const [actDoneName, setActDoneName] = useState<string | null>(null);

  const isOwner =
    Boolean(firebaseUser?.emailVerified) &&
    firebaseUser?.email?.toLowerCase() === SYSTEM_OWNER_EMAIL.toLowerCase();

  const roleUsers = useMemo(() => {
    if (!activeRolePrompt) return [];
    return staffUsers.filter(
      (u) => u.role === activeRolePrompt && u.active && u.status === 'active'
    );
  }, [staffUsers, activeRolePrompt]);

  const pendingUsers = useMemo(
    () => staffUsers.filter((u) => u.status === 'pending_activation'),
    [staffUsers]
  );

  const selectedUserObj = useMemo(
    () => roleUsers.find((u) => u.uid === selectedUid) || roleUsers[0] || null,
    [roleUsers, selectedUid]
  );

  const handleDirectorGoogleSignIn = async () => {
    setSigningInGoogle(true);
    try {
      googleProvider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, googleProvider);
      await onStaffUsersChanged();
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : 'ไม่สามารถยืนยันบัญชี Google / Gmail ได้'
      );
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOut(auth);
    onToast('info', 'ออกจากบัญชี Google / Gmail แล้ว');
  };

  const openRoleLogin = (role: StaffRole) => {
    setLoginError('');
    setPassword('');
    const matching = staffUsers.filter(
      (u) => u.role === role && u.active && u.status === 'active'
    );
    setSelectedUid(matching[0]?.uid || '');
    onSelectRolePrompt(role);
  };

  const handleStaffLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRolePrompt || !selectedUserObj) return;
    if (activeRolePrompt === 'director' && (!firebaseUser || !isDirectorGoogleAuthorized)) {
      setLoginError('กรุณายืนยันตัวตนด้วยบัญชี Gmail ผู้บริหารที่ได้รับอนุญาตก่อนเข้าสู่ระบบ');
      return;
    }
    setLoginError('');
    setLoginBusy(true);
    try {
      const session = await loginStaffMember({
        staffUid: selectedUserObj.uid,
        role: activeRolePrompt,
        password,
      });
      onSelectRolePrompt(null);
      setPassword('');
      onStaffLoggedIn(session);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleBootstrapDirector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) {
      onToast('error', `กรุณาเข้าสู่ระบบด้วย Gmail ผู้ดูแลหลัก (${SYSTEM_OWNER_EMAIL}) ก่อน`);
      return;
    }
    if (bootPw.length < 8) {
      onToast('error', 'รหัสผ่านผู้บริหารต้องมีความยาวอย่างน้อย 8 ตัวอักษร');
      return;
    }
    if (bootPw !== bootPw2) {
      onToast('error', 'ยืนยันรหัสผ่านไม่ตรงกัน');
      return;
    }
    setBootBusy(true);
    try {
      const res = await createOrBootstrapStaffUser({
        actor: null,
        username: bootName.trim(),
        role: 'director',
        password: bootPw,
      });
      await onStaffUsersChanged();
      setBootCreatedName(res.user.username);
      onToast('success', `สร้างบัญชีผู้บริหาร "${res.user.username}" เรียบร้อยแล้ว`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'ไม่สามารถสร้างบัญชีเริ่มต้นได้');
    } finally {
      setBootBusy(false);
    }
  };

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actUid) {
      onToast('error', 'กรุณาเลือกบัญชีที่รอเปิดใช้งาน');
      return;
    }
    if (actPw.length < 8 || actPw !== actPw2) {
      onToast('error', 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษรและตรงกันทั้งสองช่อง');
      return;
    }
    setActBusy(true);
    try {
      const target = pendingUsers.find((u) => u.uid === actUid);
      await activatePendingAccount({
        staffUid: actUid,
        activationCode: actCode.trim(),
        newPassword: actPw,
      });
      await onStaffUsersChanged();
      setActDoneName(target?.username || '');
      onToast('success', 'เปิดใช้งานบัญชีสำเร็จแล้ว');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'รหัสเปิดใช้งานไม่ถูกต้อง');
    } finally {
      setActBusy(false);
    }
  };

  const isDirectorPrompt = activeRolePrompt === 'director';
  const directorGatePassed = !isDirectorPrompt || (Boolean(firebaseUser) && isDirectorGoogleAuthorized);

  return (
    <>
      {/* Prototype #teamnav 5-role selector bar (works on any PC, mobile, tablet without Google login for regular staff) */}
      <nav
        id="teamnav"
        aria-label="แถบเข้าสู่ระบบทีมงาน 5 บทบาท"
        className="sticky top-0 z-30 w-full bg-[#103c2b] text-white border-b border-[#1d5e45] shadow-sm"
      >
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#ffdf85]">
              <ShieldCheck className="w-4 h-4" />
              โหมดทีมงาน MW36
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {ROLE_ALLOWLIST.map((role) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => openRoleLogin(role)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    activeRolePrompt === role
                      ? 'bg-[#f3c44b] text-[#2c1703]'
                      : 'bg-[#17513b] text-[#ecf5f0] hover:bg-[#1f6a4d]'
                  }`}
                >
                  {ROLE_LABELS[role]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {staffUsers.length === 0 && (
              <button
                type="button"
                onClick={() => {
                  setBootCreatedName(null);
                  setBootPw('');
                  setBootPw2('');
                  setBootstrapOpen(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#f3c44b] text-[#2d1704] font-bold hover:brightness-105"
              >
                <KeyRound className="w-3.5 h-3.5" />
                สร้างผู้บริหารเริ่มต้น
              </button>
            )}
            {pendingUsers.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActUid(pendingUsers[0]?.uid || '');
                  setActCode('');
                  setActPw('');
                  setActPw2('');
                  setActDoneName(null);
                  setActivateOpen(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#1f6a4d] text-[#ffdf85] font-semibold hover:bg-[#277e5d]"
              >
                <UserCheck className="w-3.5 h-3.5" />
                เปิดใช้งานบัญชีใหม่ ({pendingUsers.length})
              </button>
            )}
            {firebaseUser && (
              <button
                type="button"
                onClick={handleGoogleSignOut}
                title={`Gmail: ${firebaseUser.email || ''}`}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-[#cde3d8] hover:text-white hover:bg-[#17513b]"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">ออกจาก Gmail</span>
              </button>
            )}
            <button
              type="button"
              onClick={onCloseTeamMode}
              className="px-2 py-1.5 rounded-md text-[#cde3d8] hover:text-white hover:bg-[#17513b]"
            >
              ซ่อนแถบ
            </button>
          </div>
        </div>
      </nav>

      {/* Role-filtered Staff Login Modal */}
      <Modal
        open={Boolean(activeRolePrompt)}
        onClose={() => onSelectRolePrompt(null)}
        title={activeRolePrompt ? `เข้าสู่ระบบงาน: ${ROLE_LABELS[activeRolePrompt]}` : ''}
        subtitle={
          isDirectorPrompt
            ? 'สิทธิ์ผู้บริหาร/แอดมินต้องยืนยันด้วยบัญชี Gmail ที่ได้รับอนุญาตก่อนกรอกชื่อผู้ใช้และรหัสผ่าน'
            : 'เข้าใช้งานได้จากทุกอุปกรณ์ (คอม มือถือ แท็บเล็ต) ด้วยชื่อผู้ใช้และรหัสผ่านตามที่ผู้บริหารกำหนด'
        }
        size="sm"
      >
        <div className="space-y-4">
          {/* Director-Only Google/Gmail Gate */}
          {isDirectorPrompt && (
            <div className="space-y-2.5">
              {!firebaseUser ? (
                <div className="p-3.5 rounded-lg bg-[#fffaf0] border border-[#e4cc92] space-y-3">
                  <div className="flex items-start gap-2 text-xs text-[#7c490c]">
                    <Mail className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">ขั้นตอนที่ 1: ยืนยันบัญชี Gmail ผู้บริหาร</p>
                      <p className="mt-0.5">
                        กรุณาเข้าสู่ระบบด้วยบัญชี Gmail / Google ที่ได้รับอนุญาตก่อน เพื่อปลดล็อกสิทธิ์ผู้บริหารและแอดมิน
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={signingInGoogle}
                    onClick={handleDirectorGoogleSignIn}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#f3c44b] text-[#2e1703] text-sm font-extrabold hover:brightness-105 disabled:opacity-60"
                  >
                    <LogIn className="w-4 h-4" />
                    {signingInGoogle ? 'กำลังยืนยันบัญชี Google...' : 'เข้าสู่ระบบด้วย Google / Gmail'}
                  </button>
                </div>
              ) : checkingDirectorAuth ? (
                <div className="p-3 rounded-lg bg-[#f6f8f5] border border-[#dce5de] text-xs text-[#5a6c60]">
                  กำลังตรวจสอบสิทธิ์อีเมล {firebaseUser.email}...
                </div>
              ) : !isDirectorGoogleAuthorized ? (
                <div className="p-3.5 rounded-lg bg-[#fef3f2] border border-[#fecdca] space-y-3">
                  <div className="flex items-start gap-2 text-xs text-[#b42318]">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="min-w-0 break-words">
                      <p className="font-bold">อีเมลนี้ยังไม่ได้รับอนุญาตให้เข้าสิทธิ์ผู้บริหาร</p>
                      <p className="mt-0.5">
                        บัญชีปัจจุบัน: <span className="font-mono font-semibold">{firebaseUser.email}</span>
                      </p>
                      <p className="mt-1 text-[#7c2d12]">
                        กรุณาเปลี่ยนเป็นบัญชี Gmail ที่ได้รับอนุญาต หรือให้ผู้ดูแลระบบเพิ่มอีเมลนี้ในเมนูจัดการผู้ใช้
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={signingInGoogle}
                    onClick={handleDirectorGoogleSignIn}
                    className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-[#b42318] bg-white text-[#b42318] text-xs font-bold hover:bg-[#fff5f5]"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    เปลี่ยนบัญชี Google / Gmail
                  </button>
                </div>
              ) : (
                <div className="p-2.5 rounded-lg bg-[#e9f3ee] border border-[#b9dbc9] flex items-center justify-between gap-2 text-xs text-[#0e3d2b]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-[#14533c]" />
                    <span className="truncate font-semibold">{firebaseUser.email}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleDirectorGoogleSignIn}
                    className="shrink-0 underline font-semibold text-[#14533c] hover:text-[#0e3d2b]"
                  >
                    เปลี่ยนบัญชี
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Username + Password Form (Immediately visible for regular staff; unlocked after Gmail check for Director) */}
          {directorGatePassed &&
            (!roleUsers.length ? (
              <div className="space-y-3 text-sm text-[#5a6c60]">
                <div className="p-3.5 rounded-lg bg-[#fff7e6] border border-[#e4cc92] text-[#7c490c] flex gap-2.5">
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">ยังไม่มีบัญชีผู้ใช้ที่เปิดใช้งานในบทบาทนี้</p>
                    <p className="text-xs mt-1">
                      {staffUsers.length === 0
                        ? 'ระบบเพิ่งเริ่มใช้งาน กรุณากดปุ่ม "สร้างผู้บริหารเริ่มต้น" บนแถบด้านบนเพื่อตั้งค่าผู้บริหารคนแรก'
                        : 'หากเพิ่งนำเข้ารายชื่อจากผู้บริหาร กรุณากด "เปิดใช้งานบัญชีใหม่" หรือติดต่อผู้บริหาร'}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleStaffLoginSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#1e2d24] mb-1.5">
                    ชื่อผู้ใช้ ({ROLE_LABELS[activeRolePrompt!]})
                  </label>
                  <select
                    value={selectedUserObj?.uid || ''}
                    onChange={(e) => {
                      setSelectedUid(e.target.value);
                      setLoginError('');
                    }}
                    className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#14533c]/30 focus:border-[#14533c]"
                  >
                    {roleUsers.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.username}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1e2d24] mb-1.5">
                    รหัสผ่าน
                  </label>
                  <div className="relative">
                    <input
                      type={showPw ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      autoComplete="current-password"
                      placeholder="กรอกรหัสผ่านของท่าน"
                      className="w-full rounded-lg border border-[#cfdcd3] pl-3 pr-10 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#14533c]/30 focus:border-[#14533c]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5a6c60] hover:text-[#1e2d24]"
                      aria-label="แสดงหรือซ่อนรหัสผ่าน"
                    >
                      {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {loginError && (
                  <div className="p-3 rounded-lg bg-[#fef3f2] border border-[#fecdca] text-xs text-[#b42318] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="break-words min-w-0">{loginError}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onSelectRolePrompt(null)}
                    className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm font-medium text-[#1e2d24] hover:bg-[#f6f8f5]"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={loginBusy}
                    className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold hover:bg-[#0e3d2b] disabled:opacity-60"
                  >
                    {loginBusy ? 'กำลังตรวจสอบ...' : 'เข้าสู่ระบบ'}
                  </button>
                </div>
              </form>
            ))}
        </div>
      </Modal>

      {/* First-Time System Owner Director Bootstrap Modal */}
      <Modal
        open={bootstrapOpen}
        onClose={() => setBootstrapOpen(false)}
        title="ตั้งค่าบัญชีผู้บริหารเริ่มต้น (System Owner)"
        subtitle="สร้างบัญชีผู้บริหารคนแรกเข้าฐานข้อมูลกลาง (ต้องยืนยันด้วย Gmail ผู้ดูแลหลักก่อน)"
        size="md"
      >
        {!isOwner ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[#fffaf0] border border-[#e4cc92] text-xs text-[#7c490c] space-y-1">
              <p className="font-bold">ต้องยืนยันด้วย Gmail ผู้ดูแลหลักก่อนสร้างบัญชีเริ่มต้น</p>
              <p>
                กรุณาเข้าสู่ระบบด้วยบัญชี Google ({SYSTEM_OWNER_EMAIL})
                {firebaseUser?.email ? ` — ปัจจุบันลงชื่อเข้าใช้ด้วย ${firebaseUser.email}` : ''}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBootstrapOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={signingInGoogle}
                onClick={handleDirectorGoogleSignIn}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#f3c44b] text-[#2e1703] text-sm font-bold hover:brightness-105"
              >
                <LogIn className="w-4 h-4" />
                {signingInGoogle ? 'กำลังยืนยัน...' : 'เข้าสู่ระบบด้วย Google / Gmail'}
              </button>
            </div>
          </div>
        ) : bootCreatedName ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[#e9f3ee] border border-[#b9dbc9] text-[#0e3d2b] flex items-center gap-2 text-sm font-semibold">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              สร้างบัญชีผู้บริหาร "{bootCreatedName}" สำเร็จแล้ว
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setBootstrapOpen(false);
                  openRoleLogin('director');
                }}
                className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold hover:bg-[#0e3d2b]"
              >
                ไปหน้าเข้าสู่ระบบผู้บริหาร
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleBootstrapDirector} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                ชื่อผู้ใช้ผู้บริหาร
              </label>
              <input
                type="text"
                value={bootName}
                onChange={(e) => setBootName(e.target.value)}
                required
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
              />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  รหัสผ่าน (อย่างน้อย 8 ตัวอักษร)
                </label>
                <input
                  type="password"
                  value={bootPw}
                  onChange={(e) => setBootPw(e.target.value)}
                  required
                  minLength={8}
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  ยืนยันรหัสผ่าน
                </label>
                <input
                  type="password"
                  value={bootPw2}
                  onChange={(e) => setBootPw2(e.target.value)}
                  required
                  minLength={8}
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBootstrapOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={bootBusy}
                className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold hover:bg-[#0e3d2b] disabled:opacity-60"
              >
                {bootBusy ? 'กำลังสร้างบัญชี...' : 'สร้างบัญชีผู้บริหารเริ่มต้น'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Pending Account Activation Modal (from imported MW36-users.json — works on any device) */}
      <Modal
        open={activateOpen}
        onClose={() => setActivateOpen(false)}
        title="เปิดใช้งานบัญชีเจ้าหน้าที่ใหม่"
        subtitle="สำหรับรายชื่อที่ผู้บริหารนำเข้าจากไฟล์ MW36-users.json โดยใช้รหัสเปิดใช้งานแบบใช้ครั้งเดียว"
        size="md"
      >
        {actDoneName ? (
          <div className="space-y-4">
            <div className="p-3 rounded-lg bg-[#e9f3ee] text-[#0e3d2b] text-sm font-semibold">
              เปิดใช้งานบัญชี "{actDoneName}" เรียบร้อยแล้ว สามารถเข้าสู่ระบบได้ทันที
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setActivateOpen(false)}
                className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleActivateSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                เลือกบัญชีที่รอเปิดใช้งาน
              </label>
              <select
                value={actUid}
                onChange={(e) => setActUid(e.target.value)}
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm bg-white"
              >
                {pendingUsers.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.username} · {ROLE_LABELS[u.role]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                รหัสเปิดใช้งานแบบใช้ครั้งเดียว (รับจากผู้บริหาร)
              </label>
              <input
                type="text"
                value={actCode}
                onChange={(e) => setActCode(e.target.value)}
                required
                placeholder="เช่น MW36-A1B2C3D4"
                className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm font-mono uppercase"
              />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  ตั้งรหัสผ่านใหม่ (อย่างน้อย 8 ตัว)
                </label>
                <input
                  type="password"
                  value={actPw}
                  onChange={(e) => setActPw(e.target.value)}
                  required
                  minLength={8}
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1e2d24] mb-1">
                  ยืนยันรหัสผ่านใหม่
                </label>
                <input
                  type="password"
                  value={actPw2}
                  onChange={(e) => setActPw2(e.target.value)}
                  required
                  minLength={8}
                  className="w-full rounded-lg border border-[#cfdcd3] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setActivateOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#cfdcd3] text-sm"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={actBusy}
                className="px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold hover:bg-[#0e3d2b]"
              >
                {actBusy ? 'กำลังเปิดใช้งาน...' : 'ยืนยันเปิดใช้งานบัญชี'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
