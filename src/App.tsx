import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { auth, db, testConnection } from './lib/firebase';
import {
  DEFAULT_TARGET_SATANG,
  CAMPAIGN_EVENT_DATE,
  ROLE_LABELS,
  SYSTEM_OWNER_EMAIL,
  genId,
} from './lib/domain';
import {
  checkDirectorEmailAuthorized,
  ensureOwnerWorkstation,
  fetchAllInternalData,
  fetchPublicSnapshot,
  listStaffUsers,
  type StaffActor,
} from './lib/firestoreRepo';
import { verifyStaffSessionToken } from './lib/authApi';
import { clearAllMediaCache } from './lib/mediaStore';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastStack, type ToastItem } from './components/Toast';
import { PublicDashboard } from './components/PublicDashboard';
import { StaffAuthPanel } from './components/StaffAuthPanel';
import { IntakeWorkspace } from './components/IntakeWorkspace';
import { ReviewWorkspace } from './components/ReviewWorkspace';
import { ConfirmWorkspace } from './components/ConfirmWorkspace';
import { DirectorWorkspace } from './components/DirectorWorkspace';
import { PrWorkspace } from './components/PrWorkspace';
import type {
  AppSettings,
  AuditEvent,
  BankTransaction,
  DirectorEmail,
  Donation,
  Handover,
  Plan,
  PlanAssignment,
  PublicDonor,
  PublicMedia,
  PublicSummary,
  ReconciliationMatch,
  StaffRole,
  StaffSession,
  StaffUser,
} from './types';

function MW36AppShell() {
  // Public Read Model state (live-synced across devices via Firestore onSnapshot)
  const [publicSummary, setPublicSummary] = useState<PublicSummary | null>(null);
  const [publicDonors, setPublicDonors] = useState<PublicDonor[]>([]);
  const [publicMedia, setPublicMedia] = useState<PublicMedia[]>([]);

  // Director Google Auth Gate + In-Memory Staff Role Session (NEVER stored in localStorage)
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [isDirectorGoogleAuthorized, setIsDirectorGoogleAuthorized] = useState(false);
  const [checkingDirectorAuth, setCheckingDirectorAuth] = useState(false);
  const [showTeamBar, setShowTeamBar] = useState(false);
  const [activeRolePrompt, setActiveRolePrompt] = useState<StaffRole | null>(null);
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [staffSession, setStaffSession] = useState<StaffSession | null>(null);

  // Internal Operational State (fetched ONLY while staffSession is active)
  const [internalLoading, setInternalLoading] = useState(false);
  const [donations, setDonations] = useState<Donation[]>([]);
  const [handovers, setHandovers] = useState<Handover[]>([]);
  const [bankTx, setBankTx] = useState<BankTransaction[]>([]);
  const [matches, setMatches] = useState<ReconciliationMatch[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [assignments, setAssignments] = useState<PlanAssignment[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [directorEmails, setDirectorEmails] = useState<DirectorEmail[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    targetSatang: DEFAULT_TARGET_SATANG,
    showTarget: true,
    environment: 'staging',
    eventDate: CAMPAIGN_EVENT_DATE,
    updatedAt: '',
  });

  // Notifications
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const addToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = genId('T');
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // 1. Connectivity probe & live Public Read Model subscriptions
  useEffect(() => {
    testConnection().catch(() => {});

    // Initial snapshot fetch
    fetchPublicSnapshot()
      .then((snap) => {
        setPublicSummary(snap.summary);
        setPublicDonors(snap.donors);
        setPublicMedia(snap.media);
      })
      .catch(() => {});

    const unsubSummary = onSnapshot(
      doc(db, 'public_summary', 'current'),
      (snap) => {
        setPublicSummary(snap.exists() ? (snap.data() as PublicSummary) : null);
      },
      () => {}
    );

    const unsubDonors = onSnapshot(
      query(
        collection(db, 'public_donors'),
        where('consent', 'in', ['all', 'name', 'anon']),
        limit(600)
      ),
      (snap) => {
        setPublicDonors(snap.docs.map((d) => d.data() as PublicDonor));
      },
      () => {}
    );

    const unsubMedia = onSnapshot(
      query(collection(db, 'public_media'), where('active', '==', true), limit(80)),
      (snap) => {
        setPublicMedia(snap.docs.map((d) => d.data() as PublicMedia));
      },
      () => {}
    );

    return () => {
      unsubSummary();
      unsubDonors();
      unsubMedia();
    };
  }, []);

  // 2. Staff user roster loader (works on ANY device without Google sign-in)
  const refreshStaffUsers = useCallback(async () => {
    try {
      const list = await listStaffUsers();
      setStaffUsers(list);
    } catch {
      setStaffUsers([]);
    }
  }, []);

  useEffect(() => {
    refreshStaffUsers();
  }, [refreshStaffUsers]);

  useEffect(() => {
    if (showTeamBar) {
      refreshStaffUsers();
    }
  }, [showTeamBar, refreshStaffUsers]);

  // 3. Firebase Auth observer (Required ONLY for Director/Admin role)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user || !user.emailVerified || !user.email) {
        setIsDirectorGoogleAuthorized(false);
        setCheckingDirectorAuth(false);
        setStaffSession((prev) => (prev?.role === 'director' ? null : prev));
        return;
      }

      setCheckingDirectorAuth(true);
      try {
        const lowerEmail = user.email.toLowerCase();
        if (lowerEmail === SYSTEM_OWNER_EMAIL.toLowerCase()) {
          setIsDirectorGoogleAuthorized(true);
          await ensureOwnerWorkstation(user.uid, user.email).catch(() => {});
        } else {
          const allowed = await checkDirectorEmailAuthorized(lowerEmail);
          setIsDirectorGoogleAuthorized(allowed);
          if (!allowed) {
            setStaffSession((prev) => (prev?.role === 'director' ? null : prev));
          }
        }
      } finally {
        setCheckingDirectorAuth(false);
      }
      await refreshStaffUsers();
    });
    return () => unsub();
  }, [refreshStaffUsers]);

  const canAccessWorkspace = Boolean(
    staffSession &&
      (staffSession.role !== 'director' || (firebaseUser && isDirectorGoogleAuthorized))
  );

  // 4. Load role-scoped internal operational data when staff session is active
  const refreshInternalData = useCallback(async () => {
    if (!staffSession) return;
    if (staffSession.role === 'director' && (!firebaseUser || !isDirectorGoogleAuthorized)) {
      return;
    }
    setInternalLoading(true);
    try {
      const data = await fetchAllInternalData(staffSession.role);
      setDonations(data.donations);
      setHandovers(data.handovers);
      setBankTx(data.bankTx);
      setMatches(data.matches);
      setPlans(data.plans);
      setAssignments(data.assignments);
      setAuditEvents(data.auditEvents);
      setDirectorEmails(data.directorEmails);
      setSettings(data.settings);
      if (data.publicMedia.length > 0) {
        setPublicMedia(data.publicMedia.filter((m) => m.active));
      }
    } catch (err) {
      addToast(
        'error',
        err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลปฏิบัติงานได้'
      );
    } finally {
      setInternalLoading(false);
    }
  }, [staffSession, firebaseUser, isDirectorGoogleAuthorized, addToast]);

  useEffect(() => {
    if (canAccessWorkspace) {
      refreshInternalData();
    } else {
      // Clear sensitive operational state immediately upon logout
      setDonations([]);
      setHandovers([]);
      setBankTx([]);
      setMatches([]);
      setPlans([]);
      setAssignments([]);
      setAuditEvents([]);
      setDirectorEmails([]);
    }
  }, [canAccessWorkspace, refreshInternalData]);

  // 5. Live session revocation watcher (sessionEpoch, disabled account, or token expiry)
  useEffect(() => {
    if (!staffSession || !canAccessWorkspace) return;

    const unsubUser = onSnapshot(
      doc(db, 'staff_users', staffSession.staffUid),
      (snap) => {
        if (!snap.exists()) {
          setStaffSession(null);
          addToast('info', 'บัญชีนี้ถูกลบหรือหมดสิทธิ์ ระบบออกจากระบบอัตโนมัติ');
          return;
        }
        const liveUser = snap.data() as StaffUser;
        if (
          !liveUser.active ||
          liveUser.status !== 'active' ||
          liveUser.sessionEpoch !== staffSession.sessionEpoch
        ) {
          setStaffSession(null);
          addToast('info', 'สิทธิ์หรือรหัสผ่านมีการเปลี่ยนแปลง กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
        }
      },
      () => {}
    );

    const interval = setInterval(async () => {
      if (Date.now() >= Date.parse(staffSession.expiresAt)) {
        setStaffSession(null);
        addToast('info', 'เซสชันการทำงานหมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่');
        return;
      }
      const check = await verifyStaffSessionToken(staffSession.token).catch(() => ({ valid: true }));
      if (!check.valid) {
        setStaffSession(null);
        addToast('info', 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
      }
    }, 60_000);

    return () => {
      unsubUser();
      clearInterval(interval);
    };
  }, [staffSession, canAccessWorkspace, addToast]);

  const handleStaffLogout = () => {
    setStaffSession(null);
    clearAllMediaCache();
    addToast('info', 'ออกจากระบบเรียบร้อยแล้ว (สามารถเลือกบทบาทใหม่ได้จากแถบโหมดทีมงาน)');
  };

  // Single-Role Staff Workspace View (matching prototype staff.js: only 1 active role at a time!)
  if (staffSession && canAccessWorkspace) {
    const actor: StaffActor = {
      uid: staffSession.staffUid,
      username: staffSession.username,
      role: staffSession.role,
    };

    return (
      <div className="min-h-dvh flex flex-col bg-[#f6f8f5]">
        <header className="sticky top-0 z-30 bg-[#103c2b] text-white border-b border-[#1d5e45] shadow-sm">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#f3c44b] text-[#2e1703] flex items-center justify-center font-extrabold text-sm shrink-0">
                36
              </div>
              <div>
                <h1 className="text-sm sm:text-base font-extrabold leading-tight flex items-center gap-2">
                  MW36 Smart Giving · {ROLE_LABELS[staffSession.role]}
                  {settings.environment === 'staging' && (
                    <span className="text-[11px] font-bold text-[#ffdf85]">(Staging)</span>
                  )}
                </h1>
                <p className="text-xs text-[#cde3d8] flex flex-wrap items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#ffdf85]" />
                  <span>
                    ผู้ปฏิบัติงาน: <strong>{staffSession.username}</strong>
                  </span>
                  {staffSession.role === 'director' && firebaseUser?.email && (
                    <span className="text-[11px] text-[#ffdf85]/90">({firebaseUser.email})</span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={internalLoading}
                onClick={refreshInternalData}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#17513b] text-white text-xs font-semibold hover:bg-[#1f6a4d] disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${internalLoading ? 'animate-spin' : ''}`} />
                รีเฟรชข้อมูล
              </button>
              <button
                type="button"
                onClick={handleStaffLogout}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#f3c44b] text-[#2e1703] text-xs font-extrabold hover:brightness-105"
              >
                <LogOut className="w-3.5 h-3.5" />
                ออกจากระบบ / หน้าประชาชน
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
          {staffSession.role === 'intake' && (
            <IntakeWorkspace
              actor={actor}
              donations={donations}
              handovers={handovers}
              onRefresh={refreshInternalData}
              onToast={addToast}
            />
          )}
          {staffSession.role === 'review' && (
            <ReviewWorkspace
              actor={actor}
              donations={donations}
              handovers={handovers}
              bankTx={bankTx}
              onRefresh={refreshInternalData}
              onToast={addToast}
            />
          )}
          {staffSession.role === 'confirm' && (
            <ConfirmWorkspace
              actor={actor}
              donations={donations}
              handovers={handovers}
              bankTx={bankTx}
              onRefresh={refreshInternalData}
              onToast={addToast}
            />
          )}
          {staffSession.role === 'director' && (
            <DirectorWorkspace
              actor={actor}
              firebaseUserEmail={firebaseUser?.email || ''}
              donations={donations}
              handovers={handovers}
              bankTx={bankTx}
              matches={matches}
              plans={plans}
              assignments={assignments}
              auditEvents={auditEvents}
              staffUsers={staffUsers}
              directorEmails={directorEmails}
              settings={settings}
              onRefresh={refreshInternalData}
              onRefreshUsers={refreshStaffUsers}
              onToast={addToast}
            />
          )}
          {staffSession.role === 'pr' && (
            <PrWorkspace
              actor={actor}
              donations={donations}
              publicMedia={publicMedia}
              environment={settings.environment}
              onRefresh={refreshInternalData}
              onToast={addToast}
            />
          )}
        </main>

        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // Default Public View + Optional Collapsible #teamnav 5-role selector bar
  return (
    <div className="min-h-dvh flex flex-col bg-[#f6f8f5]">
      {showTeamBar && (
        <StaffAuthPanel
          firebaseUser={firebaseUser}
          isDirectorGoogleAuthorized={isDirectorGoogleAuthorized}
          checkingDirectorAuth={checkingDirectorAuth}
          staffUsers={staffUsers}
          activeRolePrompt={activeRolePrompt}
          onSelectRolePrompt={setActiveRolePrompt}
          onStaffLoggedIn={(session) => {
            setStaffSession(session);
            addToast(
              'success',
              `เข้าสู่ระบบงาน "${ROLE_LABELS[session.role]}" ในนาม ${session.username}`
            );
          }}
          onStaffUsersChanged={refreshStaffUsers}
          onToast={addToast}
          onCloseTeamMode={() => setShowTeamBar(false)}
        />
      )}

      <PublicDashboard
        summary={publicSummary}
        donors={publicDonors}
        publicMedia={publicMedia}
        showTeamBar={showTeamBar}
        onToggleTeamBar={() => setShowTeamBar((v) => !v)}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MW36AppShell />
    </ErrorBoundary>
  );
}
