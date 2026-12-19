import React, { Suspense, lazy, useState, useEffect, useRef, useCallback } from 'react';
import type { PersonaData } from './types';
import { Header } from './components/Header';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { StorageHealthGuard } from './components/StorageHealthGuard';
import { hasSecureStorageFailure } from './services/secureStorage';
import { CheckCircle2, X, Bot } from 'lucide-react';
import { type NavTab } from './components/MobileBottomNav';
import {
  MobileHomeView,
  MobileLiquidNav,
  LiquidGlassCanvas,
} from './mobile';
import type { PlatformId } from './agent/ui/AgentControlBar';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { LoginPage } from './auth/LoginPage';
import { FirebaseCloudSync } from './services/firebase/cloudSyncService';
import { PersonaManager } from './persona/personaManager';
import { applyDocumentDisplaySettings, isLiquidGlassEnabled, loadStoredSettings } from './settings/settingsManager';
import { unansweredQuestionsStore, type UnansweredQuestionItem } from './agent/tracker/unansweredQuestionsStore';
import { type ApplicationLogRecord } from './agent/tracker/applicationLogger';
import { QuestionMemoryBank } from './agent/memory/questionMemoryBank';
import { sendMobileSystemNotification } from './mobile/nativeNotifications';
import {
  getMinuteKey,
  isScheduleDueInCurrentMinute,
  loadAutoApplySchedule,
  saveAutoApplySchedule,
  syncAutoApplyScheduleWithNative,
} from './settings/autoApplySchedule';

const ApplicationDashboard = lazy(() =>
  import('./components/ApplicationDashboard').then((m) => ({ default: m.ApplicationDashboard }))
);
const PersonaForm = lazy(() =>
  import('./components/PersonaForm').then((m) => ({ default: m.PersonaForm }))
);
const AgentBrowser = lazy(() =>
  import('../AgentBrowser').then((m) => ({ default: m.AgentBrowser }))
);
const SubmissionCheck = lazy(() =>
  import('./components/SubmissionCheck').then((m) => ({ default: m.SubmissionCheck }))
);
const ResumeStudio = lazy(() =>
  import('./resume').then((m) => ({ default: m.ResumeStudio }))
);
const ProfilePage = lazy(() =>
  import('./profile').then((m) => ({ default: m.ProfilePage }))
);
const MobileNotificationsView = lazy(() =>
  import('./mobile/MobileNotificationsView').then((m) => ({ default: m.MobileNotificationsView }))
);
const MobileSettingsView = lazy(() =>
  import('./mobile/MobileSettingsView').then((m) => ({ default: m.MobileSettingsView }))
);

const DEFAULT_PERSONA: PersonaData = {
  fullName: 'Sai Prasad Chary',
  location: 'Hyderabad, Telangana, India',
  city: 'Hyderabad',
  state: 'Telangana',
  country: 'India',
  postalCode: '500081',
  email: 'saiprasad.chary@gmail.com',
  phone: '+91 83743 70572',
  linkedIn: 'https://linkedin.com/in/saiprasad-chary',
  gitHub: 'https://github.com/saiprasadchary-hub',
  portfolio: '',
  experienceYears: 4,
  minSalary: 18,
  workPreference: 'Remote',
  tone: 'Confident',
  techStack: ['TypeScript', 'React', 'Node.js', 'Python', 'TailwindCSS', 'PostgreSQL', 'Docker', 'AWS', 'Next.js', 'GraphQL'],
  targetRoles: ['Full Stack Engineer', 'Software Engineer', 'Frontend Developer', 'AI/ML Engineer'],
  applyMode: 'easy',
  browserMode: 'agent',
  applicationLimit: 10,
  verified: true,
  resumeChunks: {
    summary: 'High-impact Software Engineer with 4+ years of hands-on experience building scalable distributed web applications, modern React/TypeScript user interfaces, and automated AI agents.',
    skills: 'TypeScript, JavaScript, React, Next.js, Node.js, Python, PostgreSQL, Redis, Docker, Kubernetes, AWS',
    education: 'Bachelor of Technology (B.Tech) in Computer Science & Engineering',
    experience: 'Full Stack Engineer: Architected high-performance web applications, implemented automated workflows, and reduced API response latencies by 35%.',
    languages: 'English (Professional), Hindi, Telugu',
  },
};

const MainDashboard: React.FC = () => {
  const { user } = useAuth();
  const [activeTab, setActiveTabState] = useState<NavTab>('dashboard');
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [leftWidth, setLeftWidth] = useState(30); // percentage for PersonaForm on desktop
  const [pendingBrowserAction, setPendingBrowserAction] = useState<{ action: 'search' | 'fillApply' | 'autoApply'; platform: PlatformId; timestamp: number } | null>(null);
  const [isAutoApplying, setIsAutoApplying] = useState(false);
  const [stopAutoApplySignal, setStopAutoApplySignal] = useState(0);
  const [unansweredCount, setUnansweredCount] = useState<number>(() => unansweredQuestionsStore.getPendingCount());
  const [browserMounted, setBrowserMounted] = useState(false);

  const setActiveTab = useCallback((nextTab: NavTab) => {
    if (nextTab === 'browser') setBrowserMounted(true);
    setActiveTabState(nextTab);
  }, []);
  const [liquidGlassEnabled, setLiquidGlassEnabled] = useState<boolean>(() => isLiquidGlassEnabled());
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(
    () => typeof window === 'undefined' || window.innerWidth >= 768
  );
  const isResizingRef = useRef(false);
  const toastTimerRef = useRef<NodeJS.Timeout | null>(null);
  const cloudProfilesLoadedRef = useRef(false);
  const cloudProfileMigrationRef = useRef<string | null>(null);
  const lastSyncedPersonaJsonRef = useRef<string>('');

  // Initialize Persona Data with local Active Profile and Firebase Cloud Firestore
  const [persona, setPersona] = useState<PersonaData>(() => {
    try {
      const active = PersonaManager.getActiveProfile();
      if (active?.data && (active.data.fullName || active.data.email || active.data.techStack?.length || active.data.resumeText)) {
        return active.data;
      }
    } catch (e) {
      // ignore
    }
    return DEFAULT_PERSONA;
  });

  // Subscribe to real-time Persona updates from Firebase Cloud Firestore
  useEffect(() => {
    cloudProfilesLoadedRef.current = false;
    if (!user?.uid) return;
    const unsubscribe = FirebaseCloudSync.subscribeToPersona(user?.uid, (cloudData) => {
      if (cloudData && !cloudProfilesLoadedRef.current) {
        setPersona(cloudData);
      }
    });

    // Also fetch initial data if exists
    FirebaseCloudSync.getPersona(user?.uid).then((initialData) => {
      if (initialData && !cloudProfilesLoadedRef.current) {
        setPersona(initialData);
      }
    });

    return () => unsubscribe();
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid) return;
    return FirebaseCloudSync.subscribeToPersonaProfiles(user.uid, ({ profiles, activeProfileId }) => {
      if (profiles.length === 0) {
        if (cloudProfileMigrationRef.current !== user.uid) {
          cloudProfileMigrationRef.current = user.uid;
          const localProfiles = PersonaManager.getProfiles().map(({ savedResume: _savedResume, ...profile }) => profile);
          void FirebaseCloudSync.savePersonaProfiles(localProfiles, PersonaManager.getActiveProfileId(), user.uid);
        }
        return;
      }
      cloudProfilesLoadedRef.current = true;
      const restored = PersonaManager.restoreCloudProfiles(profiles, activeProfileId);
      const activeId = PersonaManager.getActiveProfileId();
      const activeProfile = restored.find((profile) => profile.id === activeId) ?? restored[0];
      if (activeProfile) setPersona(activeProfile.data);
    });
  }, [user?.uid]);

  useEffect(() => {
    const onResize = () => setIsDesktopViewport(window.innerWidth >= 768);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Save Persona changes automatically to Firebase Cloud Firestore only when serialized data changed
  useEffect(() => {
    if (!user?.uid || !(persona.fullName || persona.email || persona.techStack.length > 0)) return;
    const serialized = JSON.stringify(persona);
    if (serialized === lastSyncedPersonaJsonRef.current) return;
    const timer = setTimeout(() => {
      lastSyncedPersonaJsonRef.current = serialized;
      void FirebaseCloudSync.savePersona(persona, user.uid);
    }, 800);
    return () => clearTimeout(timer);
  }, [persona, user?.uid]);

  // Resizer mouse drag handler
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizingRef.current) return;
      const totalWidth = window.innerWidth;
      const newWidth = (e.clientX / totalWidth) * 100;
      if (newWidth >= 20 && newWidth <= 70) {
        setLeftWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      isResizingRef.current = false;
      document.body.style.cursor = 'default';
      document.body.style.userSelect = 'auto';
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  useEffect(() => {
    const handleNav = (e: Event) => {
      const custom = e as CustomEvent<{ tab?: NavTab }>;
      if (custom.detail?.tab) setActiveTab(custom.detail.tab);
    };
    window.addEventListener('zeroapply_navigate_tab', handleNav);
    return () => window.removeEventListener('zeroapply_navigate_tab', handleNav);
  }, [setActiveTab]);

  const triggerToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 4000);
  }, []);

  useEffect(() => {
    const unsub = unansweredQuestionsStore.subscribe((items) => {
      setUnansweredCount(items.filter((i) => !i.resolved).length);
    });
    const onRecorded = (e: Event) => {
      const detail = (e as CustomEvent<UnansweredQuestionItem>).detail;
      if (detail?.question) {
        triggerToast(`Skipped "${detail.question.slice(0, 38)}" — answer in Alerts`);
        sendMobileSystemNotification({
          title: `${detail.companyName || 'Application'} needs your answer`,
          body: detail.question,
          subText: 'Alerts',
          tapTab: 'qa',
        });
      }
    };
    const onAppLogged = (e: Event) => {
      const rec = (e as CustomEvent<ApplicationLogRecord>).detail;
      if (!rec) return;
      if (rec.status === 'SUCCESS') {
        sendMobileSystemNotification({
          title: `Applied to ${rec.companyName || rec.portal}`,
          body: `${rec.jobTitle} via ${rec.portal}`,
          subText: 'Applied',
          tapTab: 'qa',
        });
      } else if (rec.status === 'PARTIAL' || rec.status === 'FAILED') {
        sendMobileSystemNotification({
          title: `Action needed at ${rec.companyName || 'application'}`,
          body: `${rec.jobTitle} — ${rec.details || 'Open Alerts to review'}`,
          subText: 'Alerts',
          tapTab: 'qa',
        });
      }
    };
    const onTeach = (e: Event) => {
      const detail = (e as CustomEvent<{ question?: string; answer?: string; silent?: boolean }>).detail;
      const q = detail?.question?.trim();
      const a = detail?.answer?.trim();
      if (!q || !a) return;
      QuestionMemoryBank.getInstance().addOrUpdateEntry(q, a, 'user', 1.0);
      setPersona((prev) => ({
        ...prev,
        verifiedScreeningAnswers: {
          ...(prev.verifiedScreeningAnswers || {}),
          [q]: a,
        },
      }));
      if (user?.uid) {
        void FirebaseCloudSync.saveQuestionMemory(q, a, user.uid);
      }
      if (!detail?.silent) {
        triggerToast('Saved! Cosmic Apply will use this answer automatically next time.');
      }
    };
    window.addEventListener('zeroapply_unanswered_recorded', onRecorded);
    window.addEventListener('zeroapply_application_logged', onAppLogged);
    window.addEventListener('zeroapply_teach_answer', onTeach);
    return () => {
      unsub();
      window.removeEventListener('zeroapply_unanswered_recorded', onRecorded);
      window.removeEventListener('zeroapply_application_logged', onAppLogged);
      window.removeEventListener('zeroapply_teach_answer', onTeach);
    };
  }, [triggerToast, user?.uid]);

  useEffect(() => {
    const syncLiquidFlag = () => setLiquidGlassEnabled(isLiquidGlassEnabled());
    window.addEventListener('zeroapply_settings_updated', syncLiquidFlag);
    return () => window.removeEventListener('zeroapply_settings_updated', syncLiquidFlag);
  }, []);

  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;
  const showExitConfirmRef = useRef<boolean>(showExitConfirm);
  showExitConfirmRef.current = showExitConfirm;
  const handledScheduledTriggerIdsRef = useRef<Set<string>>(new Set());
  const isAutoApplyingRef = useRef<boolean>(isAutoApplying);
  isAutoApplyingRef.current = isAutoApplying;

  const launchScheduledAutoApply = useCallback(
    (payload: { platform?: string; role?: string; triggerId?: string }) => {
      const triggerId = payload.triggerId || `fg_${getMinuteKey()}`;
      if (handledScheduledTriggerIdsRef.current.has(triggerId)) return;
      handledScheduledTriggerIdsRef.current.add(triggerId);
      if (isAutoApplyingRef.current) return;

      const scheduleCfg = loadAutoApplySchedule();
      const targetPlatform = (payload.platform || scheduleCfg.platform || 'linkedin') as PlatformId;
      const targetRole = (payload.role || scheduleCfg.role || '').trim();
      const minuteKey = getMinuteKey();

      if (scheduleCfg.repeatMode === 'once') {
        void syncAutoApplyScheduleWithNative({
          ...scheduleCfg,
          enabled: false,
          lastTriggeredMinuteKey: minuteKey,
        });
      } else {
        saveAutoApplySchedule({
          ...scheduleCfg,
          lastTriggeredMinuteKey: minuteKey,
        });
      }

      if (targetRole) {
        setPersona((prev) => {
          const rest = (prev.targetRoles || []).filter(
            (r) => r.trim().toLowerCase() !== targetRole.toLowerCase()
          );
          const next = { ...prev, targetRoles: [targetRole, ...rest] };
          PersonaManager.updateActiveProfileData(next);
          return next;
        });
      }

      setPendingBrowserAction({
        action: 'autoApply',
        platform: targetPlatform,
        timestamp: Date.now(),
      });
      setActiveTab('browser');
      triggerToast(
        targetRole
          ? `⏰ Scheduled Auto-Apply started for "${targetRole}" on ${targetPlatform}`
          : `⏰ Scheduled Auto-Apply started on ${targetPlatform}`
      );
    },
    [setActiveTab, triggerToast]
  );

  useEffect(() => {
    const win = window as unknown as {
      __zaPendingScheduledAutoApply?: {
        platform?: string;
        role?: string;
        triggerId?: string;
      };
    };

    const consumePending = (detail?: { platform?: string; role?: string; triggerId?: string }) => {
      const payload = detail || win.__zaPendingScheduledAutoApply;
      if (!payload) return;
      delete win.__zaPendingScheduledAutoApply;
      launchScheduledAutoApply(payload);
    };

    consumePending();
    const onScheduledEvent = (e: Event) => {
      const custom = e as CustomEvent<{ platform?: string; role?: string; triggerId?: string }>;
      consumePending(custom.detail);
    };
    const fgTimer = window.setInterval(() => {
      const cfg = loadAutoApplySchedule();
      if (isScheduleDueInCurrentMinute(cfg)) {
        launchScheduledAutoApply({
          platform: cfg.platform,
          role: cfg.role,
          triggerId: `fg_${getMinuteKey()}`,
        });
      }
    }, 15_000);

    window.addEventListener('zeroapply_scheduled_auto_apply', onScheduledEvent);
    return () => {
      window.clearInterval(fgTimer);
      window.removeEventListener('zeroapply_scheduled_auto_apply', onScheduledEvent);
    };
  }, [launchScheduledAutoApply]);

  useEffect(() => {
    const win = window as unknown as {
      __zaHandleAndroidBack?: () => 'handled' | 'exit_now';
    };
    win.__zaHandleAndroidBack = () => {
      if (activeTabRef.current !== 'dashboard') {
        window.dispatchEvent(new CustomEvent('zeroapply_close_overlays'));
        setShowExitConfirm(false);
        setActiveTab('dashboard');
        return 'handled';
      }
      if (!showExitConfirmRef.current) {
        setShowExitConfirm(true);
        return 'handled';
      }
      setShowExitConfirm(false);
      return 'exit_now';
    };
    return () => {
      delete win.__zaHandleAndroidBack;
    };
  }, [setActiveTab]);

  const handleStopAutoApply = useCallback(() => {
    setStopAutoApplySignal((prev) => prev + 1);
    triggerToast('Stopping Auto-Apply...');
  }, [triggerToast]);

  const handleOpenChatGptLogin = useCallback(() => {
    setBrowserMounted(true);
    setActiveTab('browser');
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('zeroapply_open_chatgpt_login'));
    }, 120);
  }, [setActiveTab]);

  const [showFullMobileAudit, setShowFullMobileAudit] = useState(false);

  return (
    <div className={`relative isolate flex flex-col h-full w-full overflow-hidden ${liquidGlassEnabled ? 'bg-transparent' : 'bg-[#f7f9fd] dark:bg-[#050811]'} md:bg-[#f7f9fd] md:dark:bg-[#050811] max-md:pt-[env(safe-area-inset-top,0px)] font-sans text-on-surface dark:text-slate-200`}>
      {liquidGlassEnabled && <LiquidGlassCanvas paused={activeTab === 'browser'} />}
      {/* Top Navigation Header with Tab Switcher */}
      <Header activeTab={activeTab} setActiveTab={setActiveTab} attentionCount={unansweredCount} />

      {/* Main Content Area: Desktop Split vs Mobile Liquid Glass Home */}
      <main className={`flex-1 flex flex-col md:flex-row overflow-hidden relative ${activeTab === 'dashboard' ? 'mobile-tab-enter' : 'hidden'}`}>
        {/* Mobile Liquid Glass Home (Persona + Stats) */}
        <div className="md:hidden flex-1 flex flex-col overflow-hidden">
          <MobileHomeView
            persona={persona}
            setPersona={setPersona}
            onSaveToast={triggerToast}
            onNavigateToResume={() => setActiveTab('resume')}
            onOpenChatGptLogin={handleOpenChatGptLogin}
            isAutoApplying={isAutoApplying}
            onStopAutoApply={handleStopAutoApply}
            onLaunchBrowser={(action, platform) => {
              setPendingBrowserAction({ action, platform, timestamp: Date.now() });
              setActiveTab('browser');
              triggerToast(
                action === 'search'
                  ? `Searching ${platform} for listings...`
                  : action === 'autoApply'
                    ? `🚀 Full Auto-Apply launched for ${platform} (Searching & Applying)!`
                    : `Autonomous Fill & Apply started for ${platform}!`
              );
            }}
          />
        </div>

        {/* Desktop Persona Section (skipped on mobile viewports to avoid downloading desktop code) */}
        {isDesktopViewport && (
          <>
            <section
              style={{ '--persona-width': `${leftWidth}%` } as React.CSSProperties}
              className="hidden md:flex w-full md:w-[var(--persona-width)] bg-surface flex-col overflow-y-auto border-r border-outline-variant shrink-0 transition-none"
            >
              <Suspense fallback={null}>
                <PersonaForm
                  persona={persona}
                  setPersona={setPersona}
                  onSaveToast={triggerToast}
                  onNavigateToResume={() => setActiveTab('resume')}
                  onOpenChatGptLogin={handleOpenChatGptLogin}
                  isAutoApplying={isAutoApplying}
                  onStopAutoApply={handleStopAutoApply}
                  onLaunchBrowser={(action, platform) => {
                    setPendingBrowserAction({ action, platform, timestamp: Date.now() });
                    setActiveTab('browser');
                    triggerToast(
                      action === 'search'
                        ? `Searching ${platform} for listings...`
                        : action === 'autoApply'
                          ? `🚀 Full Auto-Apply launched for ${platform} (Searching & Applying)!`
                          : `Autonomous Fill & Apply started for ${platform}!`
                    );
                  }}
                />
              </Suspense>
            </section>

            {/* Desktop Draggable Resizer */}
            <div
              onMouseDown={() => {
                isResizingRef.current = true;
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';
              }}
              className="hidden md:block resizer w-1.5 surgical-line h-full z-30 shrink-0 select-none cursor-col-resize hover:bg-cyan-400 transition-colors"
              title="Drag to resize panes"
            />

            {/* Desktop Application Insights Section */}
            <section className="hidden md:flex flex-1 bg-white flex-col h-full overflow-hidden">
              <Suspense fallback={null}>
                <ApplicationDashboard />
              </Suspense>
            </section>
          </>
        )}
      </main>

      <main className={`flex-1 flex overflow-hidden relative mobile-nav-spacer max-md:pb-[86px] md:pb-0 ${activeTab === 'browser' ? 'mobile-tab-enter' : 'hidden'}`}>
        {browserMounted && (
          <Suspense fallback={null}>
            <AgentBrowser
              active={activeTab === 'browser'}
              persona={persona}
              onSaveToast={triggerToast}
              pendingAction={pendingBrowserAction}
              onNavigateToTab={setActiveTab}
              onAutoApplyingChange={setIsAutoApplying}
              stopSignal={stopAutoApplySignal}
            />
          </Suspense>
        )}
      </main>

      <main className={`flex-1 flex overflow-hidden relative ${activeTab === 'qa' ? 'mobile-tab-enter' : 'hidden'}`}>
        <Suspense fallback={null}>
          {!showFullMobileAudit && (
            <div className="md:hidden flex-1 flex flex-col overflow-hidden">
              <MobileNotificationsView
                persona={persona}
                setPersona={setPersona}
                onSaveToast={triggerToast}
                onOpenFullRecovery={() => setShowFullMobileAudit(true)}
              />
            </div>
          )}
          <div className={`${showFullMobileAudit ? 'flex' : 'hidden md:flex'} flex-1 flex-col overflow-hidden`}>
            {showFullMobileAudit && (
              <div className="md:hidden px-4 py-2 bg-white border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Full Submission Audit</span>
                <button
                  type="button"
                  onClick={() => setShowFullMobileAudit(false)}
                  className="text-xs font-bold text-slate-700 px-2.5 py-1 rounded-full bg-slate-100"
                >
                  Back to Liquid View
                </button>
              </div>
            )}
            <SubmissionCheck />
          </div>
        </Suspense>
      </main>

      <main className={`flex-1 min-h-0 flex flex-col overflow-hidden relative mobile-nav-spacer max-md:pb-[86px] md:pb-0 ${activeTab === 'resume' ? 'mobile-tab-enter' : 'hidden'}`}>
        <Suspense fallback={null}>
          <ResumeStudio
            active={activeTab === 'resume'}
            persona={persona}
            onSaveToast={triggerToast}
          />
        </Suspense>
      </main>

      <main className={`flex-1 flex overflow-hidden relative ${activeTab === 'profile' ? 'mobile-tab-enter' : 'hidden'}`}>
        <Suspense fallback={null}>
          <div className="md:hidden flex-1 flex flex-col overflow-hidden">
            <MobileSettingsView
              persona={persona}
              setPersona={setPersona}
              onSaveToast={triggerToast}
            />
          </div>
          <div className="hidden md:flex flex-1 overflow-hidden">
            <ProfilePage
              persona={persona}
              onUpdatePersona={setPersona}
              onNavigateToTab={setActiveTab}
              onToast={triggerToast}
            />
          </div>
        </Suspense>
      </main>

      {/* Floating Liquid Glass Mobile Bottom Navigation Bar */}
      <MobileLiquidNav activeTab={activeTab} setActiveTab={setActiveTab} attentionCount={unansweredCount} />

      {/* Android Back Exit Confirmation Dialog */}
      {showExitConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-confirm-title"
          className="fixed inset-0 z-[260] flex items-end sm:items-center justify-center p-4 bg-slate-900/35 backdrop-blur-sm animate-fadeIn"
          onClick={() => setShowExitConfirm(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-white/95 border border-slate-200/90 shadow-2xl p-5 text-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="exit-confirm-title" className="text-base font-bold text-slate-900">
              Exit Cosmic Apply?
            </h2>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              Are you sure you want to leave the app? Press Back again or tap Exit.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowExitConfirm(false)}
                className="px-4 py-2 rounded-full text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors"
              >
                Stay
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowExitConfirm(false);
                  const host = (window as unknown as { __zaAppHost?: { exitApp?: () => void } }).__zaAppHost;
                  if (host?.exitApp) host.exitApp();
                  else window.close();
                }}
                className="px-4 py-2 rounded-full text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 transition-colors"
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Toast Notification */}
      {toastMessage && (
        <div role="status" aria-live="polite" className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 bg-zinc-900 text-white px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 z-50 animate-slideUp text-xs font-semibold">
          <CheckCircle2 size={16} className="text-cyan-400 shrink-0" />
          <span>{toastMessage}</span>
          <button type="button" aria-label="Dismiss notification" onClick={() => setToastMessage(null)} className="ml-2 opacity-60 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
};

const AppContent: React.FC = () => {
  const { user, isGuest, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen w-full bg-[#fbfbfd] flex flex-col items-center justify-center text-zinc-900">
        <div className="relative flex items-center justify-center mb-3">
          <div className="w-12 h-12 rounded-xl bg-zinc-900 flex items-center justify-center shadow-lg shadow-zinc-900/10 animate-pulse">
            <Bot size={24} className="text-emerald-400" />
          </div>
        </div>
        <p className="text-xs font-medium text-zinc-500 animate-pulse">Initializing Cosmic Apply...</p>
      </div>
    );
  }

  if (!user && !isGuest) {
    return <LoginPage />;
  }

  return <MainDashboard />;
};

export const App: React.FC = () => {
  const isMobilePreview =
    typeof window !== 'undefined' &&
    window.self === window.top &&
    new URLSearchParams(window.location.search).get('mobile') === '1';

  // Apply theme (.dark), textSize, accentColor, and reduce-motion classes on <html> whenever settings or system color scheme change.
  useEffect(() => {
    const applyDisplaySettings = () => {
      if (hasSecureStorageFailure()) return;
      applyDocumentDisplaySettings(loadStoredSettings());
    };
    applyDisplaySettings();
    const colorSchemeMq = window.matchMedia?.('(prefers-color-scheme: dark)');
    window.addEventListener('zeroapply_settings_updated', applyDisplaySettings);
    colorSchemeMq?.addEventListener?.('change', applyDisplaySettings);
    return () => {
      window.removeEventListener('zeroapply_settings_updated', applyDisplaySettings);
      colorSchemeMq?.removeEventListener?.('change', applyDisplaySettings);
    };
  }, []);

  if (isMobilePreview) {
    return (
      <div className="min-h-screen w-screen bg-slate-900 flex flex-col items-center justify-center p-4 gap-3">
        <div className="flex items-center gap-3 text-white text-xs">
          <span className="font-bold">Cosmic Apply Mobile Liquid Glass (390×844)</span>
          <a href="/" className="px-3 py-1 rounded-full bg-white/15 hover:bg-white/25 font-semibold">
            Switch to Desktop
          </a>
        </div>
        <div className="w-[390px] h-[844px] max-h-[calc(100vh-72px)] rounded-[40px] border-[8px] border-slate-800 shadow-2xl overflow-hidden bg-white">
          <iframe
            src="/"
            title="Cosmic Apply Mobile Preview"
            className="w-full h-full border-0"
          />
        </div>
      </div>
    );
  }

  return (
    <StorageHealthGuard><AuthProvider>
      <AppUpdateBanner />
      <AppContent />
    </AuthProvider></StorageHealthGuard>
  );
};

export default App;
