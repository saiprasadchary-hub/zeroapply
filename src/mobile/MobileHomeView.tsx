import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Edit3,
  Zap,
  CheckCircle2,
  FileText,
  Download,
  Upload,
  Plus,
  Trash2,
  ExternalLink,
  Square,
  X,
} from 'lucide-react';
import appLogo from '../assets/logo.png';
import type { PersonaData, WorkLocation, PersonaTone, ApplyMode } from '../types';
import type { BrowserMode } from '../browserSelect/types';
import type { PlatformId } from '../agent/ui/AgentControlBar';
import { ApplicationLogger, type ApplicationLogRecord } from '../agent/tracker/applicationLogger';
import { dailyQuotaManager } from '../agent/stealth/dailyQuotaManager';
import { initWebLlmEngine } from '../agent/llm/webLlmEngine';
import { useAuth } from '../auth/AuthContext';
import { FirebaseCloudSync } from '../services/firebase/cloudSyncService';
import { PersonaManager, type PersonaProfile } from '../persona/personaManager';
import { autoFillPersonaFromResume } from '../resume-autofill';
import { saveResumeFileToStorage, getSavedResumeFileFromStorage } from '../agent/autofill/resumeInjector';
import { HierarchicalMemory } from '../agent/memory/hierarchicalMemory';
import { AtsScoreCard } from '../ats';
import { stealthEngine, type StealthSpeedMode } from '../agent/stealth';
import { isValidTimeZone } from '../agent/localLlm/availabilityFacts';
import { loadStoredSettings, saveStoredSettings } from '../settings/settingsManager';

interface MobileHomeViewProps {
  persona: PersonaData;
  setPersona: React.Dispatch<React.SetStateAction<PersonaData>>;
  onSaveToast: (msg: string) => void;
  onNavigateToResume: () => void;
  onLaunchBrowser: (action: 'search' | 'fillApply' | 'autoApply', platform: PlatformId) => void;
  onOpenChatGptLogin?: () => void;
  isAutoApplying?: boolean;
  onStopAutoApply?: () => void;
}

const PLATFORMS: Array<{ id: PlatformId; label: string }> = [
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'naukri', label: 'Naukri' },
  { id: 'unstop', label: 'Unstop' },
  { id: 'indeed', label: 'Indeed' },
  { id: 'glassdoor', label: 'Glassdoor' },
  { id: 'auto', label: 'Auto Detect' },
];

const GENDER_OPTIONS = ['Not provided', 'Male', 'Female', 'Non-binary', 'Prefer not to say'] as const;
const SALARY_PRESETS = [3, 12, 35, 100] as const;
const BATCH_PRESETS = [1, 10, 25, 50] as const;
const OVERLAP_ZONES: Array<{ key: 'pacific' | 'eastern' | 'central' | 'mountain' | 'india'; label: string }> = [
  { key: 'pacific', label: 'Pacific time overlap' },
  { key: 'eastern', label: 'Eastern time overlap' },
  { key: 'central', label: 'Central time overlap' },
  { key: 'mountain', label: 'Mountain time overlap' },
  { key: 'india', label: 'India time overlap' },
];

const RESUME_CHUNK_KEYS = [
  'summary',
  'experience',
  'education',
  'skills',
  'projects',
  'workAuthorization',
  'references',
] as const;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not store the uploaded resume.'));
    reader.onload = () => {
      const value = String(reader.result || '');
      const base64 = value.includes(',') ? value.split(',')[1] : '';
      if (!base64) reject(new Error('Could not read the uploaded resume.'));
      else resolve(base64);
    };
    reader.readAsDataURL(file);
  });
}

function triStateToString(val: boolean | undefined): 'unset' | 'yes' | 'no' {
  if (val === true) return 'yes';
  if (val === false) return 'no';
  return 'unset';
}

function stringToTriState(val: string): boolean | undefined {
  if (val === 'yes') return true;
  if (val === 'no') return false;
  return undefined;
}

export const MobileHomeView: React.FC<MobileHomeViewProps> = ({
  persona,
  setPersona,
  onSaveToast,
  onNavigateToResume,
  onLaunchBrowser,
  onOpenChatGptLogin,
  isAutoApplying = false,
  onStopAutoApply,
}) => {
  const { user } = useAuth();
  const resumeInputRef = useRef<HTMLInputElement>(null);
  const [subTab, setSubTab] = useState<'persona' | 'stats'>('persona');
  const [platform, setPlatform] = useState<PlatformId>('linkedin');
  const [profiles, setProfiles] = useState<PersonaProfile[]>(() => PersonaManager.getProfiles());
  const [activeProfileId, setActiveProfileId] = useState<string>(() => PersonaManager.getActiveProfileId());
  const [newProfileName, setNewProfileName] = useState('');
  const [isParsingResume, setIsParsingResume] = useState(false);
  const [savedResumeName, setSavedResumeName] = useState<string>(() => getSavedResumeFileFromStorage()?.name || '');
  const [logs, setLogs] = useState<ApplicationLogRecord[]>(() => ApplicationLogger.getLogs());
  const [remainingQuota, setRemainingQuota] = useState<number>(() => dailyQuotaManager.getRemainingQuota());
  const [historyFilter, setHistoryFilter] = useState<'all' | 'SUCCESS' | 'PARTIAL' | 'FAILED'>('all');
  const [roleInput, setRoleInput] = useState('');
  const quickRoleInputRef = useRef<HTMLInputElement>(null);
  const activeQuickRoleRef = useRef<string>(persona.targetRoles?.[0] || '');
  const userEditedQuickRoleRef = useRef(false);
  const [quickRoleDraft, setQuickRoleDraft] = useState(() => persona.targetRoles?.[0] || '');
  const syncQuickRole = (nextRole?: string) => {
    const clean = (nextRole || '').trim();
    userEditedQuickRoleRef.current = false;
    activeQuickRoleRef.current = clean;
    setQuickRoleDraft(clean);
  };
  const primaryRoleFromPersona = persona.targetRoles?.[0] || '';
  useEffect(() => {
    if (!userEditedQuickRoleRef.current && primaryRoleFromPersona !== activeQuickRoleRef.current) {
      activeQuickRoleRef.current = primaryRoleFromPersona;
      setQuickRoleDraft(primaryRoleFromPersona);
    }
  }, [primaryRoleFromPersona]);
  const [skillInput, setSkillInput] = useState('');
  const [qaQuestion, setQaQuestion] = useState('');
  const [qaAnswer, setQaAnswer] = useState('');
  const [stealthConfig, setStealthConfig] = useState(() => stealthEngine.getConfig());
  const [chatgptApplyMode, setChatgptApplyMode] = useState<boolean>(
    () => loadStoredSettings().chatgptApplyMode === true
  );

  useEffect(() => {
    const syncChatGptFlag = () => setChatgptApplyMode(loadStoredSettings().chatgptApplyMode === true);
    window.addEventListener('zeroapply_settings_updated', syncChatGptFlag);
    return () => window.removeEventListener('zeroapply_settings_updated', syncChatGptFlag);
  }, []);

  useEffect(() => {
    const unsubLogs = ApplicationLogger.subscribe((updated) => {
      setLogs(updated);
      setRemainingQuota(dailyQuotaManager.getRemainingQuota());
    });
    return () => {
      unsubLogs();
    };
  }, []);

  const stats = useMemo(() => {
    let submitted = 0;
    let skipped = 0;
    let failed = 0;
    for (const log of logs) {
      if (log.status === 'SUCCESS') submitted++;
      else if (log.status === 'PARTIAL') skipped++;
      else if (log.status === 'FAILED') failed++;
    }
    return { submitted, skipped, failed, total: logs.length };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    if (historyFilter === 'all') return logs.slice(0, 25);
    return logs.filter((l) => l.status === historyFilter).slice(0, 25);
  }, [logs, historyFilter]);

  const resumeWordCount = useMemo(() => {
    const txt = persona.resumeText?.trim();
    return txt ? txt.split(/\s+/).length : 0;
  }, [persona.resumeText]);

  const updatePersona = (updater: (prev: PersonaData) => PersonaData) => {
    setPersona((prev) => {
      const next = updater(prev);
      PersonaManager.updateActiveProfileData(next);
      return next;
    });
  };

  const updateField = <K extends keyof PersonaData>(key: K, value: PersonaData[K]) => {
    updatePersona((prev) => ({ ...prev, [key]: value }));
  };

  const handleSwitchProfile = (id: string) => {
    PersonaManager.setActiveProfileId(id);
    const active = PersonaManager.getActiveProfile();
    setActiveProfileId(active.id);
    setPersona(active.data);
    syncQuickRole(active.data.targetRoles?.[0]);
    setSavedResumeName(active.savedResume?.name || getSavedResumeFileFromStorage()?.name || '');
    onSaveToast(`Switched to profile "${active.name}"`);
  };

  const handleCreateProfile = () => {
    const name = newProfileName.trim();
    if (!name) return;
    const created = PersonaManager.createProfile(name, persona);
    setProfiles(PersonaManager.getProfiles());
    setActiveProfileId(created.id);
    setNewProfileName('');
    onSaveToast(`Created profile "${created.name}"`);
  };

  const handleDeleteProfile = (id: string) => {
    if (profiles.length <= 1) {
      onSaveToast('Cannot delete the only profile');
      return;
    }
    const remaining = PersonaManager.deleteProfile(id);
    const active = PersonaManager.getActiveProfile();
    setProfiles(remaining);
    setActiveProfileId(active.id);
    setPersona(active.data);
    syncQuickRole(active.data.targetRoles?.[0]);
    onSaveToast('Profile deleted');
  };

  const handleResumeUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsParsingResume(true);
    try {
      const { updatedPersona, fieldsCount } = await autoFillPersonaFromResume(file, persona);
      const savedResume = {
        name: file.name,
        type: file.type || 'application/pdf',
        base64Data: await readFileAsBase64(file),
      };
      saveResumeFileToStorage(savedResume);
      setSavedResumeName(file.name);
      setPersona(updatedPersona);
      syncQuickRole(updatedPersona.targetRoles?.[0]);
      HierarchicalMemory.onPersonaOrResumeUpdated(updatedPersona);
      PersonaManager.updateActiveProfileData(updatedPersona, savedResume);
      onSaveToast(
        fieldsCount > 0
          ? `Auto-filled ${fieldsCount} attributes from "${file.name}"`
          : `Saved "${file.name}" as active resume`
      );
    } catch (err: unknown) {
      onSaveToast(err instanceof Error ? err.message : `Failed to parse "${file.name}"`);
    } finally {
      setIsParsingResume(false);
      if (resumeInputRef.current) resumeInputRef.current.value = '';
    }
  };

  const handleSaveAndSync = async () => {
    PersonaManager.updateActiveProfileData(persona);
    if (user?.uid) {
      await FirebaseCloudSync.savePersona(persona, user.uid);
    }
    onSaveToast('Persona saved & synced to cloud');
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(persona, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zeroapply-persona-${(persona.fullName || 'candidate').toLowerCase().replace(/\s+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onSaveToast('Persona backup exported');
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as Partial<PersonaData>;
      updatePersona((prev) => ({ ...prev, ...parsed }));
      if (parsed.targetRoles !== undefined) {
        syncQuickRole(parsed.targetRoles?.[0]);
      }
      onSaveToast('Persona backup imported');
    } catch {
      onSaveToast('Invalid JSON backup file');
    }
    e.target.value = '';
  };

  const handleStealthToggle = () => {
    const next = { ...stealthConfig, enabled: !stealthConfig.enabled };
    stealthEngine.updateConfig({ enabled: next.enabled });
    setStealthConfig(stealthEngine.getConfig());
  };

  const handleStealthModeChange = (mode: StealthSpeedMode) => {
    const updated = stealthEngine.setMode(mode);
    setStealthConfig(updated);
  };

  const currentLpa = persona.currentCtcLpa ?? 0;
  const expectedLpa = persona.expectedSalaryLpa ?? persona.minSalary ?? 0;
  const batchLimit = persona.applicationLimit ?? 10;

  return (
    <div className="mobile-liquid-stage min-h-full w-full overflow-y-auto pb-24">
      <header className="px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <div className="flex items-center gap-2.5">
          <img
            src={appLogo}
            alt="Cosmic Apply"
            className="w-9 h-9 object-contain shrink-0 drop-shadow-xs"
          />
          <h1 className="text-base font-bold text-[#09090B] dark:text-white leading-tight">Cosmic Apply</h1>
        </div>
        <div data-glass className="liquid-crystal-card px-3 py-1.5 rounded-full flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
            {remainingQuota} left
          </span>
        </div>
      </header>

      <div className="px-4 max-w-md mx-auto flex flex-col gap-3.5">
        {/* Segmented Control */}
        <div
          role="tablist"
          aria-label="Home sections"
          data-glass
          className="liquid-crystal-card grid grid-cols-2 p-1 rounded-full gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'persona'}
            onClick={() => setSubTab('persona')}
            className={`py-2 px-3 rounded-full text-xs font-bold transition-all cursor-pointer ${subTab === 'persona' ? 'bg-[#0F172A] text-white shadow-sm' : 'text-slate-600'
              }`}
          >
            Candidate Persona
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'stats'}
            onClick={() => setSubTab('stats')}
            className={`py-2 px-3 rounded-full text-xs font-bold transition-all cursor-pointer ${subTab === 'stats' ? 'bg-[#0F172A] text-white shadow-sm' : 'text-slate-600'
              }`}
          >
            Application Stats
          </button>
        </div>

        {subTab === 'persona' ? (
          <>
            {/* Quick Launch Bar */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#09090B]">Quick Launch</h2>
                <select
                  aria-label="Target job platform"
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as PlatformId)}
                  className="liquid-glass-input rounded-full px-3 py-1 text-xs font-semibold text-slate-900"
                >
                  {PLATFORMS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="mobile-quick-job-role"
                  className="text-[11px] font-semibold text-slate-600"
                >
                  Job Role to Apply For
                </label>
                <div className="relative flex items-center">
                  <input
                    ref={quickRoleInputRef}
                    id="mobile-quick-job-role"
                    type="text"
                    aria-label="Job role or title to apply for"
                    placeholder="Type any job role (e.g. Python Developer)..."
                    value={quickRoleDraft}
                    onChange={(e) => {
                      userEditedQuickRoleRef.current = true;
                      const val = e.target.value;
                      setQuickRoleDraft(val);
                      const trimmed = val.trim();
                      const prevSlot = activeQuickRoleRef.current.trim().toLowerCase();
                      const remaining = (persona.targetRoles || []).filter((r) => {
                        const lower = r.trim().toLowerCase();
                        return lower !== prevSlot && (!trimmed || lower !== trimmed.toLowerCase());
                      });
                      if (trimmed) {
                        activeQuickRoleRef.current = trimmed;
                        updateField('targetRoles', [trimmed, ...remaining]);
                      } else {
                        activeQuickRoleRef.current = '';
                        updateField('targetRoles', remaining);
                      }
                    }}
                    className="liquid-glass-input w-full rounded-xl pl-3 pr-8 py-2 text-xs font-semibold text-slate-900"
                  />
                  {quickRoleDraft && (
                    <button
                      type="button"
                      aria-label="Clear job role"
                      onClick={() => {
                        userEditedQuickRoleRef.current = true;
                        const prevSlot = activeQuickRoleRef.current.trim().toLowerCase();
                        setQuickRoleDraft('');
                        activeQuickRoleRef.current = '';
                        if (prevSlot) {
                          updateField(
                            'targetRoles',
                            (persona.targetRoles || []).filter((r) => r.trim().toLowerCase() !== prevSlot)
                          );
                        }
                        requestAnimationFrame(() => quickRoleInputRef.current?.focus());
                      }}
                      className="absolute right-2 p-1 rounded-full text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!quickRoleDraft.trim()) {
                      onSaveToast('Enter the job role you want to search or apply for');
                      quickRoleInputRef.current?.focus();
                      return;
                    }
                    onLaunchBrowser('search', platform);
                  }}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-full bg-slate-100/90 border border-slate-300/80 text-xs font-bold text-slate-900 cursor-pointer active:scale-95"
                >
                  <Search size={14} />
                  <span>Search Jobs</span>
                </button>
                <button
                  type="button"
                  onClick={() => onLaunchBrowser('fillApply', platform)}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-full bg-slate-100/90 border border-slate-300/80 text-xs font-bold text-slate-900 cursor-pointer active:scale-95"
                >
                  <Edit3 size={14} />
                  <span>Fill &amp; Apply</span>
                </button>
              </div>
              <button
                type="button"
                aria-pressed={isAutoApplying}
                onClick={() => {
                  if (isAutoApplying) {
                    onStopAutoApply?.();
                    return;
                  }
                  if (!quickRoleDraft.trim()) {
                    onSaveToast('Enter the job role you want to apply for first');
                    quickRoleInputRef.current?.focus();
                    return;
                  }
                  void initWebLlmEngine('review-start').catch(() => {});
                  onLaunchBrowser('autoApply', platform);
                }}
                className={isAutoApplying
                  ? 'w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-full text-xs font-bold cursor-pointer bg-red-600 hover:bg-red-700 active:bg-red-800 text-white shadow-md shadow-red-600/30 transition-all active:scale-95'
                  : 'obsidian-cta w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-full text-xs font-bold cursor-pointer'
                }
              >
                {isAutoApplying ? <Square size={14} className="fill-current" /> : <Zap size={15} />}
                <span>{isAutoApplying ? 'Stop Auto-Apply' : 'Start Auto-Apply'}</span>
              </button>

              {/* ChatGPT Apply Mode (0 API Cost Temporary Chat Batching) */}
              <div className="rounded-xl bg-white/75 border border-slate-200/80 px-3 py-2.5 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900">ChatGPT Apply Mode</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold ${
                          chatgptApplyMode
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200/80 text-slate-600'
                        }`}
                      >
                        {chatgptApplyMode ? 'ON • 0 API Cost' : 'OFF'}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-slate-600 leading-snug mt-0.5">
                      Batches open questions in ChatGPT Temporary Chat using your resume &amp; GitHub; asks you for personal details like DOB
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={chatgptApplyMode}
                    aria-label="Toggle ChatGPT Apply Mode"
                    onClick={() => {
                      const next = !chatgptApplyMode;
                      const current = loadStoredSettings();
                      saveStoredSettings({ ...current, chatgptApplyMode: next });
                      setChatgptApplyMode(next);
                      onSaveToast(
                        next
                          ? 'ChatGPT Apply Mode ON — log in once in Browser if needed'
                          : 'ChatGPT Apply Mode OFF — using Built-in Local AI'
                      );
                    }}
                    className={`relative w-11 h-6 rounded-full transition-colors duration-150 shrink-0 cursor-pointer ${
                      chatgptApplyMode ? 'bg-[#0F172A]' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                        chatgptApplyMode ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </button>
                </div>
                {chatgptApplyMode && onOpenChatGptLogin && (
                  <button
                    type="button"
                    onClick={onOpenChatGptLogin}
                    className="self-start inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900 text-white text-[10.5px] font-bold cursor-pointer active:scale-95"
                  >
                    <ExternalLink size={11} />
                    <span>Open ChatGPT Login</span>
                  </button>
                )}
              </div>
            </section>

            {/* Start from your resume + ATS Readiness Estimate */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#09090B]">Start from your resume</h2>
                  <p className="text-[11px] text-slate-600">
                    Upload once to fill your profile and memory automatically.
                  </p>
                </div>
                {savedResumeName && (
                  <span className="shrink-0 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                    Auto-filled
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[10.5px] font-semibold text-slate-500">Saved Resume Profile</span>
                <div className="flex gap-1.5">
                  <select
                    aria-label="Active profile"
                    value={activeProfileId}
                    onChange={(e) => handleSwitchProfile(e.target.value)}
                    className="liquid-glass-input flex-1 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-900"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {profiles.length > 1 && (
                    <button
                      type="button"
                      aria-label="Delete active profile"
                      onClick={() => handleDeleteProfile(activeProfileId)}
                      className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="New profile name..."
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  className="liquid-glass-input flex-1 min-w-0 rounded-xl px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={handleCreateProfile}
                  className="shrink-0 px-3 py-1.5 rounded-xl bg-slate-200 text-xs font-bold text-slate-900 flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={13} />
                  <span>New</span>
                </button>
              </div>

              {savedResumeName ? (
                <div className="rounded-xl bg-white/75 border border-slate-200/80 p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[9px] font-bold">
                        {savedResumeName.toLowerCase().endsWith('.docx') ? 'DOCX' : 'PDF'}
                      </span>
                      <p className="text-xs font-bold text-slate-900 truncate">{savedResumeName}</p>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {resumeWordCount} words • Uploaded &amp; Parsed
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => resumeInputRef.current?.click()}
                    className="shrink-0 px-3 py-1.5 rounded-full bg-slate-100 border border-slate-300 text-[11px] font-bold text-slate-900 cursor-pointer"
                  >
                    Replace
                  </button>
                </div>
              ) : null}

              <input
                ref={resumeInputRef}
                type="file"
                accept=".pdf,.docx"
                onChange={handleResumeUpload}
                className="hidden"
              />
              {!savedResumeName && (
                <button
                  type="button"
                  disabled={isParsingResume}
                  onClick={() => resumeInputRef.current?.click()}
                  className="w-full py-2.5 px-3 rounded-xl bg-white/80 border border-dashed border-slate-400 flex items-center justify-center gap-2 text-xs font-bold text-slate-900 cursor-pointer"
                >
                  <Upload size={14} />
                  <span>{isParsingResume ? 'Parsing Resume...' : 'Upload PDF / DOCX to Auto-Fill'}</span>
                </button>
              )}

              <AtsScoreCard
                persona={persona}
                resumeText={persona.resumeText}
                resumeChunks={persona.resumeChunks}
                fileName={savedResumeName || `${persona.fullName || 'Candidate'}_Resume.pdf`}
                onNavigateToResume={onNavigateToResume}
              />
            </section>

            {/* 01 About you */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#09090B]">
                  <span className="font-mono text-slate-500 mr-1.5">01</span>About you
                </h2>
                <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={persona.verified}
                    onChange={(e) => updateField('verified', e.target.checked)}
                  />
                  <CheckCircle2 size={12} /> Verified
                </label>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">Full Name</span>
                <input
                  type="text"
                  value={persona.fullName}
                  onChange={(e) => updateField('fullName', e.target.value)}
                  className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </label>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">Gender (optional)</span>
                <div className="flex flex-wrap gap-1.5">
                  {GENDER_OPTIONS.map((g) => {
                    const selected = (persona.gender || 'Not provided') === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => updateField('gender', g === 'Not provided' ? '' : g)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer border ${selected
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white/75 text-slate-700 border-slate-300'
                          }`}
                      >
                        {g}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] text-slate-500">
                  Used for gender questions. Required forms without a matching answer need your input.
                </p>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">Location</span>
                <input
                  type="text"
                  value={persona.location}
                  onChange={(e) => updateField('location', e.target.value)}
                  className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">Email Address</span>
                <input
                  type="email"
                  value={persona.email}
                  onChange={(e) => updateField('email', e.target.value)}
                  className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">Phone Number</span>
                <input
                  type="tel"
                  value={persona.phone}
                  onChange={(e) => updateField('phone', e.target.value)}
                  className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-900 tabular-nums"
                />
              </label>
            </section>

            {/* 02 Professional links */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
              <h2 className="text-sm font-bold text-[#09090B]">
                <span className="font-mono text-slate-500 mr-1.5">02</span>Professional links
              </h2>
              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600">LinkedIn Profile</span>
                  {persona.linkedIn && (
                    <a
                      href={persona.linkedIn}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] font-semibold text-slate-800 inline-flex items-center gap-0.5"
                    >
                      Open <ExternalLink size={10} />
                    </a>
                  )}
                </div>
                <input
                  type="url"
                  value={persona.linkedIn || ''}
                  onChange={(e) => updateField('linkedIn', e.target.value)}
                  className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </label>
              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600">GitHub Repository</span>
                  {persona.gitHub && (
                    <a
                      href={persona.gitHub}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] font-semibold text-slate-800 inline-flex items-center gap-0.5"
                    >
                      Open <ExternalLink size={10} />
                    </a>
                  )}
                </div>
                <input
                  type="url"
                  value={persona.gitHub || ''}
                  onChange={(e) => updateField('gitHub', e.target.value)}
                  className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">Portfolio URL</span>
                <input
                  type="url"
                  value={persona.portfolio || ''}
                  onChange={(e) => updateField('portfolio', e.target.value)}
                  className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </label>
            </section>

            {/* 03 Work preferences */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
              <h2 className="text-sm font-bold text-[#09090B]">
                <span className="font-mono text-slate-500 mr-1.5">03</span>Work preferences
              </h2>
              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600">Experience Level</span>
                  <span className="font-mono text-xs font-bold text-slate-900">
                    {persona.experienceYears ?? 0} Years
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={20}
                  value={persona.experienceYears ?? 0}
                  onChange={(e) => updateField('experienceYears', Number(e.target.value) || 0)}
                  className="w-full accent-[#0F172A]"
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600">₹ Min Salary Expectation</span>
                  <span className="font-mono text-xs font-bold text-slate-900">₹{expectedLpa} LPA</span>
                </div>
                <input
                  type="number"
                  min={0}
                  value={expectedLpa}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    updatePersona((prev) => ({ ...prev, minSalary: val, expectedSalaryLpa: val }));
                  }}
                  className="liquid-glass-input w-full rounded-xl px-3 py-2 text-xs tabular-nums"
                />
                <div className="flex flex-wrap gap-1.5">
                  {SALARY_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        updatePersona((prev) => ({ ...prev, minSalary: preset, expectedSalaryLpa: preset }))
                      }
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer border ${expectedLpa === preset
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white/75 text-slate-700 border-slate-300'
                        }`}
                    >
                      ₹{preset} LPA
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold text-slate-600">Workplace Preference</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['Remote', 'Hybrid', 'On-site'] as WorkLocation[]).map((wp) => (
                    <button
                      key={wp}
                      type="button"
                      onClick={() => updateField('workPreference', wp)}
                      className={`py-2 rounded-full text-xs font-bold cursor-pointer border ${persona.workPreference === wp
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white/75 text-slate-700 border-slate-300'
                        }`}
                    >
                      {wp}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* 04 Answer style */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2">
              <h2 className="text-sm font-bold text-[#09090B]">
                <span className="font-mono text-slate-500 mr-1.5">04</span>Answer style
              </h2>
              <div className="grid grid-cols-3 gap-1.5">
                {(['Confident', 'Minimalist', 'Detailed'] as PersonaTone[]).map((toneOpt) => (
                  <button
                    key={toneOpt}
                    type="button"
                    onClick={() => updateField('tone', toneOpt)}
                    className={`py-2 rounded-full text-xs font-bold cursor-pointer border ${persona.tone === toneOpt
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-white/75 text-slate-700 border-slate-300'
                      }`}
                  >
                    {toneOpt}
                  </button>
                ))}
              </div>
            </section>

            {/* 05 Skills */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#09090B]">
                  <span className="font-mono text-slate-500 mr-1.5">05</span>Skills
                </h2>
                <span className="font-mono text-[11px] font-semibold text-slate-600">
                  {(persona.techStack || []).length} skills
                </span>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Add skill (e.g. TypeScript)..."
                  value={skillInput}
                  onChange={(e) => setSkillInput(e.target.value)}
                  className="liquid-glass-input flex-1 min-w-0 rounded-xl px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = skillInput.trim();
                    if (trimmed && !persona.techStack.includes(trimmed)) {
                      updateField('techStack', [...persona.techStack, trimmed]);
                      setSkillInput('');
                    }
                  }}
                  className="shrink-0 px-3 py-1.5 rounded-xl bg-slate-200 text-xs font-bold text-slate-900 cursor-pointer"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(persona.techStack || []).map((skill) => (
                  <button
                    key={skill}
                    type="button"
                    onClick={() =>
                      updateField(
                        'techStack',
                        persona.techStack.filter((s) => s !== skill)
                      )
                    }
                    className="px-2.5 py-1 rounded-full bg-white/90 border border-slate-300 text-slate-800 text-[11px] font-medium cursor-pointer"
                  >
                    {skill} ×
                  </button>
                ))}
              </div>
            </section>

            {/* 06 Target roles */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
              <h2 className="text-sm font-bold text-[#09090B]">
                <span className="font-mono text-slate-500 mr-1.5">06</span>Target roles
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {(persona.targetRoles || []).map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() =>
                      updateField(
                        'targetRoles',
                        persona.targetRoles.filter((r) => r !== role)
                      )
                    }
                    className="px-2.5 py-1 rounded-full bg-slate-900 text-white text-[11px] font-medium cursor-pointer"
                  >
                    {role} ×
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Add target role..."
                  value={roleInput}
                  onChange={(e) => setRoleInput(e.target.value)}
                  className="liquid-glass-input flex-1 min-w-0 rounded-xl px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = roleInput.trim();
                    if (trimmed && !persona.targetRoles.includes(trimmed)) {
                      updateField('targetRoles', [...persona.targetRoles, trimmed]);
                      setRoleInput('');
                    }
                  }}
                  className="shrink-0 px-3 py-1.5 rounded-xl bg-slate-200 text-xs font-bold text-slate-900 cursor-pointer"
                >
                  Add Role
                </button>
              </div>
            </section>

            {/* 07 Employment Status, Current CTC, Notice & Availability */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
              <h2 className="text-sm font-bold text-[#09090B]">
                <span className="font-mono text-slate-500 mr-1.5">07</span>Employment Status &amp; Current CTC
              </h2>
              <p className="text-[11px] text-slate-600">
                Are you a fresher or currently working in a company?
              </p>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updatePersona((prev) => ({
                      ...prev,
                      employmentStatus: 'fresher',
                      currentCtcLpa: 0,
                      noticePeriodDays: 0,
                    }))
                  }
                  className={`rounded-xl p-3 text-left border cursor-pointer ${(persona.employmentStatus || 'fresher') === 'fresher'
                    ? 'bg-white border-[#0F172A]'
                    : 'bg-white/60 border-slate-300'
                    }`}
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-slate-900">Fresher / Student</p>
                    {(persona.employmentStatus || 'fresher') === 'fresher' && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Current CTC: 0 LPA • Immediate joiner (0 days)
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => updateField('employmentStatus', 'currently_working')}
                  className={`rounded-xl p-3 text-left border cursor-pointer ${persona.employmentStatus === 'currently_working'
                    ? 'bg-white border-[#0F172A]'
                    : 'bg-white/60 border-slate-300'
                    }`}
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-slate-900">Currently Working</p>
                    {persona.employmentStatus === 'currently_working' && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Working at company with current LPA compensation
                  </p>
                </button>
              </div>

              {(persona.employmentStatus || 'fresher') === 'fresher' && (
                <p className="text-[10px] text-emerald-800 bg-emerald-50/80 border border-emerald-200/80 rounded-xl px-3 py-2 leading-relaxed">
                  Fresher auto-fill configured: Questions asking for &quot;Current CTC&quot; will be filled with 0 LPA (or ₹0 INR), and &quot;Notice Period&quot; with 0 days.
                </p>
              )}

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-600">Current CTC (LPA)</span>
                  <input
                    type="number"
                    min={0}
                    value={currentLpa}
                    onChange={(e) => updateField('currentCtcLpa', Number(e.target.value) || 0)}
                    className="liquid-glass-input rounded-xl px-3 py-2 text-xs tabular-nums"
                  />
                  <span className="text-[10px] font-mono text-slate-500">
                    ₹{(currentLpa * 100000).toLocaleString('en-IN')} INR / year
                  </span>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-600">Notice Period (Days)</span>
                  <input
                    type="number"
                    min={0}
                    value={persona.noticePeriodDays ?? 0}
                    onChange={(e) => updateField('noticePeriodDays', Number(e.target.value) || 0)}
                    className="liquid-glass-input rounded-xl px-3 py-2 text-xs tabular-nums"
                  />
                  <span className="text-[10px] text-slate-500">0 = Immediate joiner</span>
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">
                  Current Company <span className="text-slate-400">(Fills &quot;Current employer&quot;)</span>
                </span>
                <input
                  type="text"
                  placeholder="e.g. Acme Corp (leave blank if fresher)"
                  value={persona.currentCompany || ''}
                  onChange={(e) => updateField('currentCompany', e.target.value)}
                  className="liquid-glass-input rounded-xl px-3 py-2 text-xs"
                />
              </label>

              <div className="pt-1 border-t border-slate-200/60 flex flex-col gap-1.5">
                <span className="text-xs font-bold text-slate-900">Notice status &amp; joining dates</span>
                <span className="text-[10px] text-slate-500">
                  Joining availability and serving notice are different facts. Leave unknown dates blank.
                </span>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">Notice status</span>
                <select
                  value={persona.noticeStatus || ''}
                  onChange={(e) =>
                    updateField(
                      'noticeStatus',
                      (e.target.value || undefined) as PersonaData['noticeStatus']
                    )
                  }
                  className="liquid-glass-input rounded-xl px-2.5 py-2 text-xs"
                >
                  <option value="">Not provided</option>
                  <option value="not_serving">Not currently serving notice</option>
                  <option value="serving">Currently serving notice</option>
                  <option value="relieved">Already relieved from my last company</option>
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-600">Earliest joining date</span>
                  <input
                    type="date"
                    value={persona.joiningDate || ''}
                    onChange={(e) => updateField('joiningDate', e.target.value)}
                    className="liquid-glass-input rounded-xl px-2.5 py-2 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-600">Last working date</span>
                  <input
                    type="date"
                    value={persona.lastWorkingDate || ''}
                    onChange={(e) => updateField('lastWorkingDate', e.target.value)}
                    className="liquid-glass-input rounded-xl px-2.5 py-2 text-xs"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-600">
                  Desired/expected salary (in LPA)
                </span>
                <input
                  type="number"
                  min={0}
                  value={expectedLpa}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    updatePersona((prev) => ({ ...prev, expectedSalaryLpa: val, minSalary: val }));
                  }}
                  className="liquid-glass-input rounded-xl px-3 py-2 text-xs tabular-nums"
                />
                <span className="text-[10px] text-slate-500">
                  1 LPA = ₹100,000 per year. Used for both freshers &amp; working applicants.
                </span>
              </label>

              {/* Availability & working hours */}
              <div className="pt-2 border-t border-slate-200/70 flex flex-col gap-2">
                <p className="text-xs font-bold text-slate-900">Availability &amp; working hours</p>
                <p className="text-[10px] text-slate-500">
                  AutoApply uses these saved choices for shift and time-zone questions. Leave unknown preferences unanswered.
                </p>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-600">Local time zone</span>
                  <input
                    type="text"
                    placeholder="e.g. Asia/Kolkata"
                    value={persona.availability?.timeZone || ''}
                    onChange={(e) =>
                      updateField('availability', {
                        ...(persona.availability || {}),
                        timeZone: e.target.value,
                      })
                    }
                    className="liquid-glass-input rounded-xl px-3 py-2 text-xs"
                  />
                  {persona.availability?.timeZone && !isValidTimeZone(persona.availability.timeZone) && (
                    <span className="text-[10px] text-rose-600">Enter a valid IANA time zone (e.g. Asia/Kolkata)</span>
                  )}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-semibold text-slate-600">Available from</span>
                    <input
                      type="time"
                      value={persona.availability?.start || ''}
                      onChange={(e) =>
                        updateField('availability', {
                          ...(persona.availability || {}),
                          start: e.target.value,
                        })
                      }
                      className="liquid-glass-input rounded-xl px-2.5 py-2 text-xs"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-semibold text-slate-600">Available until</span>
                    <input
                      type="time"
                      value={persona.availability?.end || ''}
                      onChange={(e) =>
                        updateField('availability', {
                          ...(persona.availability || {}),
                          end: e.target.value,
                        })
                      }
                      className="liquid-glass-input rounded-xl px-2.5 py-2 text-xs"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-semibold text-slate-600">Night shifts</span>
                    <select
                      value={triStateToString(persona.availability?.nightShift)}
                      onChange={(e) =>
                        updateField('availability', {
                          ...(persona.availability || {}),
                          nightShift: stringToTriState(e.target.value),
                        })
                      }
                      className="liquid-glass-input rounded-xl px-2.5 py-2 text-xs"
                    >
                      <option value="unset">Not specified</option>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-semibold text-slate-600">Rotating shifts</span>
                    <select
                      value={triStateToString(persona.availability?.rotatingShift)}
                      onChange={(e) =>
                        updateField('availability', {
                          ...(persona.availability || {}),
                          rotatingShift: stringToTriState(e.target.value),
                        })
                      }
                      className="liquid-glass-input rounded-xl px-2.5 py-2 text-xs"
                    >
                      <option value="unset">Not specified</option>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {OVERLAP_ZONES.map(({ key, label }) => (
                    <label key={key} className="flex flex-col gap-1">
                      <span className="text-[10px] font-semibold text-slate-600">{label}</span>
                      <select
                        value={triStateToString(persona.availability?.overlap?.[key])}
                        onChange={(e) =>
                          updateField('availability', {
                            ...(persona.availability || {}),
                            overlap: {
                              ...(persona.availability?.overlap || {}),
                              [key]: stringToTriState(e.target.value),
                            },
                          })
                        }
                        className="liquid-glass-input rounded-xl px-2 py-1.5 text-xs"
                      >
                        <option value="unset">Not specified</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            </section>

            {/* 08 AutoApply Launch Hub */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
              <h2 className="text-sm font-bold text-[#09090B]">
                <span className="font-mono text-slate-500 mr-1.5">08</span>AutoApply Launch Hub
              </h2>
              <p className="text-[11px] text-slate-600">
                {persona.applyMode === 'normal'
                  ? 'Applies only to external company site postings (skips Easy Apply)'
                  : persona.applyMode === 'both'
                  ? 'Applies to all jobs: both Easy Apply & external company sites'
                  : 'Applies only to in-platform Easy Apply postings'}
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {(['easy', 'normal', 'both'] as ApplyMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => updateField('applyMode', mode)}
                    className={`py-2 rounded-full text-xs font-bold cursor-pointer border ${persona.applyMode === mode
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-white/75 text-slate-700 border-slate-300'
                      }`}
                  >
                    {mode === 'easy' ? 'Easy Apply' : mode === 'normal' ? 'Normal Apply' : 'Both'}
                  </button>
                ))}
              </div>

              {/* Application Batch Limit */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600">Application Batch Limit</span>
                  <span className="font-mono text-xs font-bold text-slate-900">{batchLimit} jobs max</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateField('applicationLimit', Math.max(1, batchLimit - 1))}
                    className="w-8 h-8 rounded-full bg-white/80 border border-slate-300 font-bold text-sm cursor-pointer"
                  >
                    -
                  </button>
                  <div className="flex-1 grid grid-cols-4 gap-1">
                    {BATCH_PRESETS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => updateField('applicationLimit', n)}
                        className={`py-1.5 rounded-full text-xs font-bold cursor-pointer border ${batchLimit === n
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white/75 text-slate-700 border-slate-300'
                          }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => updateField('applicationLimit', Math.min(50, batchLimit + 1))}
                    className="w-8 h-8 rounded-full bg-white/80 border border-slate-300 font-bold text-sm cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Human-paced browsing */}
              <div className="rounded-xl bg-white/65 border border-slate-200/80 p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">Human-paced browsing</span>
                  <button
                    type="button"
                    onClick={handleStealthToggle}
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold cursor-pointer ${stealthConfig.enabled
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-200 text-slate-600'
                      }`}
                  >
                    {stealthConfig.enabled ? 'ACTIVE' : 'OFF'}
                  </button>
                </div>
                {stealthConfig.enabled && (
                  <>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600">Human Typing &amp; Mouse Cadence:</span>
                      <span className="font-mono font-bold text-slate-900">
                        {stealthConfig.typingSpeedWPM} WPM avg
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['natural', 'careful', 'fast'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => handleStealthModeChange(mode)}
                          className={`py-1.5 rounded-full text-[11px] font-bold capitalize cursor-pointer border ${stealthConfig.mode === mode
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white/75 text-slate-700 border-slate-300'
                            }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      Uses natural typing, pointer movement, and reading pauses while respecting site checkpoints.
                    </p>
                  </>
                )}
              </div>

              {/* Submission Check Notices */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div>
                  <p className="text-xs font-bold text-slate-900">Submission Check Notices</p>
                  <p className="text-[10px] text-slate-500">
                    Show or hide &quot;Checking a previous submission&quot; prompt. When OFF, confirmation is checked automatically without asking.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateField('showSubmissionCheckPrompt', !persona.showSubmissionCheckPrompt)
                  }
                  className={`shrink-0 px-3 py-1 rounded-full text-[10px] font-mono font-bold cursor-pointer ${persona.showSubmissionCheckPrompt
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-200 text-slate-600'
                    }`}
                >
                  {persona.showSubmissionCheckPrompt ? 'ON' : 'OFF'}
                </button>
              </div>

              {/* Browser selection */}
              <div className="flex flex-col gap-1.5 pt-1">
                <span className="text-[11px] font-semibold text-slate-600">Browser selection</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => updateField('browserMode', 'own' as BrowserMode)}
                    className={`rounded-xl p-2.5 text-left border cursor-pointer ${(persona.browserMode || 'own') === 'own'
                      ? 'bg-white border-[#0F172A]'
                      : 'bg-white/60 border-slate-300'
                      }`}
                  >
                    <p className="text-xs font-bold text-slate-900">In-app browser</p>
                    <p className="text-[10px] text-slate-600">Cosmic Apply Agent Browser</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateField('browserMode', 'agent' as BrowserMode)}
                    className={`rounded-xl p-2.5 text-left border cursor-pointer ${persona.browserMode === 'agent'
                      ? 'bg-white border-[#0F172A]'
                      : 'bg-white/60 border-slate-300'
                      }`}
                  >
                    <p className="text-xs font-bold text-slate-900">Real Chrome</p>
                    <p className="text-[10px] text-slate-600">Recommended • Saved logins</p>
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 leading-relaxed">
                  Chrome opens in its own window. Its saved logins are separate from the in-app browser and your personal Chrome profile.
                </p>
              </div>

              <button
                type="button"
                aria-pressed={isAutoApplying}
                onClick={() => {
                  if (isAutoApplying) {
                    onStopAutoApply?.();
                    return;
                  }
                  if (typeof navigator !== 'undefined' && !navigator.onLine) {
                    onSaveToast('Offline mode: internet is needed to apply to jobs. Resume, ATS & Profile work offline.');
                    return;
                  }
                  void initWebLlmEngine('review-start').catch(() => {});
                  onLaunchBrowser('autoApply', platform);
                }}
                className={isAutoApplying
                  ? 'w-full py-3 rounded-full text-xs font-bold cursor-pointer flex items-center justify-center gap-2 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white shadow-md shadow-red-600/30 transition-all active:scale-95'
                  : 'obsidian-cta w-full py-3 rounded-full text-xs font-bold cursor-pointer flex items-center justify-center gap-2'
                }
              >
                {isAutoApplying ? <Square size={14} className="fill-current" /> : <Zap size={15} />}
                <span>{isAutoApplying ? 'Stop Auto-Apply' : 'Review & start AutoApply'}</span>
              </button>
            </section>

            {/* Verified Screening Answers & Resume Chunks */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
              <h2 className="text-sm font-bold text-[#09090B]">Verified Screening Answers</h2>
              <div className="flex flex-col gap-1.5">
                <input
                  type="text"
                  placeholder="Exact question (e.g. Rate DSA 1-10)"
                  value={qaQuestion}
                  onChange={(e) => setQaQuestion(e.target.value)}
                  className="liquid-glass-input rounded-xl px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="Verified answer"
                    value={qaAnswer}
                    onChange={(e) => setQaAnswer(e.target.value)}
                    className="liquid-glass-input flex-1 min-w-0 rounded-xl px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const q = qaQuestion.trim();
                      const a = qaAnswer.trim();
                      if (!q || !a) return;
                      updateField('verifiedScreeningAnswers', {
                        ...(persona.verifiedScreeningAnswers || {}),
                        [q]: a,
                      });
                      setQaQuestion('');
                      setQaAnswer('');
                      onSaveToast('Verified screening answer added');
                    }}
                    className="shrink-0 px-3 py-1.5 rounded-xl bg-slate-200 text-xs font-bold text-slate-900 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
              {Object.entries(persona.verifiedScreeningAnswers || {}).map(([q, a]) => (
                <div
                  key={q}
                  className="rounded-xl bg-white/80 border border-slate-200 px-2.5 py-2 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-slate-900 truncate">{q}</p>
                    <p className="text-[11px] text-slate-600 truncate">{a}</p>
                  </div>
                  <button
                    type="button"
                    aria-label="Remove verified answer"
                    onClick={() => {
                      const copy = { ...(persona.verifiedScreeningAnswers || {}) };
                      delete copy[q];
                      updateField('verifiedScreeningAnswers', copy);
                    }}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}

              <details className="pt-1">
                <summary className="text-xs font-bold text-slate-800 cursor-pointer">
                  Resume RAG Chunks ({RESUME_CHUNK_KEYS.length})
                </summary>
                <div className="mt-2 flex flex-col gap-2">
                  {RESUME_CHUNK_KEYS.map((chunkKey) => (
                    <label key={chunkKey} className="flex flex-col gap-1">
                      <span className="text-[10px] font-semibold uppercase text-slate-500">
                        {chunkKey}
                      </span>
                      <textarea
                        rows={2}
                        value={persona.resumeChunks?.[chunkKey] || ''}
                        onChange={(e) =>
                          updateField('resumeChunks', {
                            ...(persona.resumeChunks || {}),
                            [chunkKey]: e.target.value,
                          })
                        }
                        className="liquid-glass-input rounded-xl px-2.5 py-1.5 text-xs"
                      />
                    </label>
                  ))}
                </div>
              </details>
            </section>

            {/* Save, Resume Studio & Backup */}
            <section data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleSaveAndSync}
                className="obsidian-cta w-full py-2.5 rounded-full text-xs font-bold cursor-pointer"
              >
                Save &amp; Sync Persona
              </button>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={onNavigateToResume}
                  className="flex items-center justify-center gap-1 py-2 rounded-full bg-slate-100 border border-slate-300 text-[11px] font-bold text-slate-800 cursor-pointer"
                >
                  <FileText size={13} />
                  <span>Resume</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="flex items-center justify-center gap-1 py-2 rounded-full bg-slate-100 border border-slate-300 text-[11px] font-bold text-slate-800 cursor-pointer"
                >
                  <Download size={13} />
                  <span>Export</span>
                </button>
                <label className="flex items-center justify-center gap-1 py-2 rounded-full bg-slate-100 border border-slate-300 text-[11px] font-bold text-slate-800 cursor-pointer">
                  <Upload size={13} />
                  <span>Import</span>
                  <input type="file" accept=".json" onChange={handleImportJson} className="hidden" />
                </label>
              </div>
            </section>
          </>
        ) : (
          /* PANEL 2: Application Stats */
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <div data-glass className="liquid-crystal-card rounded-2xl p-3.5">
                <p className="text-[11px] font-semibold text-slate-600">Applied</p>
                <p className="text-2xl font-bold text-[#0F172A] tabular-nums">{stats.submitted}</p>
              </div>
              <div data-glass className="liquid-crystal-card rounded-2xl p-3.5">
                <p className="text-[11px] font-semibold text-slate-600">Daily Quota Left</p>
                <p className="text-2xl font-bold text-emerald-700 tabular-nums">{remainingQuota}</p>
              </div>
              <div data-glass className="liquid-crystal-card rounded-2xl p-3.5">
                <p className="text-[11px] font-semibold text-slate-600">Skipped / Paused</p>
                <p className="text-2xl font-bold text-amber-700 tabular-nums">{stats.skipped}</p>
              </div>
              <div data-glass className="liquid-crystal-card rounded-2xl p-3.5">
                <p className="text-[11px] font-semibold text-slate-600">Total Logged</p>
                <p className="text-2xl font-bold text-slate-800 tabular-nums">{stats.total}</p>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {(['all', 'SUCCESS', 'PARTIAL', 'FAILED'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setHistoryFilter(status)}
                  className={`py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${historyFilter === status
                    ? 'bg-[#0F172A] text-white'
                    : 'liquid-crystal-card text-slate-700'
                    }`}
                >
                  {status === 'all' ? 'All' : status === 'SUCCESS' ? 'Applied' : status === 'PARTIAL' ? 'Partial' : 'Failed'}
                </button>
              ))}
            </div>

            <section className="flex flex-col gap-2">
              {filteredLogs.length === 0 ? (
                <div data-glass className="liquid-crystal-card rounded-2xl p-6 text-center text-xs text-slate-600">
                  No logged applications yet. Launch Auto-Apply from Quick Launch!
                </div>
              ) : (
                filteredLogs.map((item) => (
                  <div
                    key={item.id}
                    data-glass
                    className="liquid-crystal-card rounded-2xl p-3.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {item.jobTitle || 'Untitled Role'}
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">
                        {item.companyName || item.portal} • {new Date(item.timestamp).toLocaleDateString()}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${item.status === 'SUCCESS'
                        ? 'bg-emerald-100 text-emerald-800'
                        : item.status === 'PARTIAL'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-rose-100 text-rose-800'
                        }`}
                    >
                      {item.status}
                    </span>
                  </div>
                ))
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
};
