import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Database,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { PersonaData } from '../types';
import { ApplicationLogger, type ApplicationLogRecord } from '../agent/tracker/applicationLogger';
import { QALogger, type QALogPair, type QALogRecord } from '../agent/tracker/qaLogger';
import { listSubmissionEvidence, type SubmissionEvidenceBundle } from '../agent/tracker/submissionEvidenceStore';
import { getScopedQuestionMemory } from '../agent/memory/scopedQuestionMemory';
import { QuestionMemoryBank } from '../agent/memory/questionMemoryBank';
import { unansweredQuestionsStore, type UnansweredQuestionItem } from '../agent/tracker/unansweredQuestionsStore';
import { communityNotificationStore, type CommunityNotification } from '../agent/tracker/communityNotificationStore';
import { useAuth } from '../auth/AuthContext';
import { FirebaseCloudSync } from '../services/firebase/cloudSyncService';

interface MobileNotificationsViewProps {
  persona: PersonaData;
  setPersona: React.Dispatch<React.SetStateAction<PersonaData>>;
  onSaveToast: (msg: string) => void;
  onOpenFullRecovery: () => void;
}

type NotificationTab = 'attention' | 'applied' | 'memory';

function matchAppliedQaPairs(
  item: ApplicationLogRecord,
  qaLogs: readonly QALogRecord[],
  evidenceBundles: readonly SubmissionEvidenceBundle[]
): QALogPair[] {
  const matchedEvidence = evidenceBundles.find(
    (b) =>
      (item.evidenceId && b.id === item.evidenceId) ||
      (item.jobUrl && b.jobUrl && b.jobUrl === item.jobUrl) ||
      (item.companyName &&
        item.jobTitle &&
        b.companyName.toLowerCase() === item.companyName.toLowerCase() &&
        b.jobTitle.toLowerCase() === item.jobTitle.toLowerCase())
  );
  if (matchedEvidence && matchedEvidence.answers.length > 0) {
    return matchedEvidence.answers.map((a) => ({
      question: a.question,
      answer: a.answer,
      source: a.source,
    }));
  }

  const matchedQa = qaLogs.find(
    (q) =>
      (item.jobUrl && q.url && q.url === item.jobUrl) ||
      (item.companyName &&
        item.jobTitle &&
        (q.companyName || q.company || '').toLowerCase() === item.companyName.toLowerCase() &&
        q.jobTitle.toLowerCase() === item.jobTitle.toLowerCase())
  );
  return matchedQa?.qaPairs || [];
}

function sourceLabel(source?: string): string {
  const low = (source || '').toLowerCase();
  if (low === 'user') return 'Saved';
  if (low === 'llm' || low === 'ollama' || low === 'webllm') return 'AI';
  if (low === 'ats autofill' || low === 'verified form value') return 'Auto';
  return 'Profile';
}

export const MobileNotificationsView: React.FC<MobileNotificationsViewProps> = ({
  persona,
  setPersona,
  onSaveToast,
  onOpenFullRecovery,
}) => {
  const { user } = useAuth();
  const [tab, setTab] = useState<NotificationTab>('attention');
  const [logs, setLogs] = useState<ApplicationLogRecord[]>(() => ApplicationLogger.getLogs());
  const [qaLogs, setQaLogs] = useState<QALogRecord[]>(() => QALogger.getLogs());
  const [evidenceList, setEvidenceList] = useState<SubmissionEvidenceBundle[]>([]);
  const [unanswered, setUnanswered] = useState<UnansweredQuestionItem[]>(() => unansweredQuestionsStore.getPending());
  const [alerts, setAlerts] = useState<CommunityNotification[]>(() => communityNotificationStore.getNotifications());
  const [memorySearch, setMemorySearch] = useState('');
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});
  const [expandedAppliedId, setExpandedAppliedId] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  // Pull-to-refresh state
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadEvidence = useCallback(async () => {
    try {
      const list = await listSubmissionEvidence();
      setEvidenceList(list);
    } catch {
      // IndexedDB unavailable in some environments
    }
  }, []);

  useEffect(() => {
    void loadEvidence();
    const unsubLogs = ApplicationLogger.subscribe(setLogs);
    const unsubQa = QALogger.subscribe(setQaLogs);
    const unsubUnanswered = unansweredQuestionsStore.subscribe((items) =>
      setUnanswered(items.filter((i) => !i.resolved))
    );
    const unsubAlerts = communityNotificationStore.subscribe(setAlerts);
    return () => {
      unsubLogs();
      unsubQa();
      unsubUnanswered();
      unsubAlerts();
    };
  }, [loadEvidence]);

  const handleRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setLogs(ApplicationLogger.getLogs());
    setQaLogs(QALogger.getLogs());
    setUnanswered(unansweredQuestionsStore.getPending());
    setAlerts(communityNotificationStore.getNotifications());
    await loadEvidence();
    setRefreshTick((t) => t + 1);
    await new Promise((r) => setTimeout(r, 380));
    setIsRefreshing(false);
    setPullDistance(0);
    onSaveToast('Alerts refreshed');
  }, [isRefreshing, loadEvidence, onSaveToast]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollTop > 2 || isRefreshing) {
      touchStartYRef.current = null;
      return;
    }
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current === null || isRefreshing) return;
    const el = scrollRef.current;
    if (el && el.scrollTop > 2) {
      touchStartYRef.current = null;
      setPullDistance(0);
      return;
    }
    const currentY = e.touches[0]?.clientY ?? touchStartYRef.current;
    const delta = currentY - touchStartYRef.current;
    if (delta > 0) {
      setPullDistance(Math.min(82, delta * 0.45));
    } else {
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    if (touchStartYRef.current === null) return;
    touchStartYRef.current = null;
    if (pullDistance >= 52) {
      void handleRefresh();
    } else {
      setPullDistance(0);
    }
  };

  const memoryEntries = useMemo(() => {
    void refreshTick;
    const globalBank = QuestionMemoryBank.getInstance();
    const scopedBank = getScopedQuestionMemory(persona);
    const mergedMap = new Map<string, { key: string; entry: ReturnType<QuestionMemoryBank['getAllEntries']>[number]['entry'] }>();
    for (const item of [...scopedBank.getAllEntries(), ...globalBank.getAllEntries()]) {
      mergedMap.set(item.key, item);
    }
    const all = Array.from(mergedMap.values()).sort((a, b) => (b.entry.timestamp || 0) - (a.entry.timestamp || 0));
    if (!memorySearch.trim()) return all.slice(0, 80);
    const q = memorySearch.toLowerCase();
    return all
      .filter((item) => (item.entry.rawQuestion || item.key).toLowerCase().includes(q) || item.entry.answer.toLowerCase().includes(q))
      .slice(0, 80);
  }, [persona, memorySearch, refreshTick]);

  const attentionLogs = useMemo(
    () => logs.filter((l) => l.status === 'PARTIAL' || l.status === 'FAILED'),
    [logs]
  );

  const submittedLogs = useMemo(
    () => logs.filter((l) => l.status === 'SUCCESS'),
    [logs]
  );

  const handleSaveAnswer = async (
    question: string,
    answer: string,
    resolvedId?: string,
    attentionLogId?: string
  ) => {
    const trimmed = answer.trim();
    if (!trimmed) return;
    QuestionMemoryBank.getInstance().addOrUpdateEntry(question, trimmed, 'user', 1.0);
    getScopedQuestionMemory(persona).addOrUpdateEntry(question, trimmed, 'user', 1.0);
    unansweredQuestionsStore.markResolved(resolvedId || question, trimmed);
    if (attentionLogId) {
      ApplicationLogger.deleteLog(attentionLogId);
    }
    setPersona((prev) => ({
      ...prev,
      verifiedScreeningAnswers: {
        ...(prev.verifiedScreeningAnswers || {}),
        [question]: trimmed,
      },
    }));
    if (user?.uid) {
      await FirebaseCloudSync.saveQuestionMemory(question, trimmed, user.uid);
    }
    setDraftAnswers((prev) => {
      const next = { ...prev };
      if (resolvedId) delete next[resolvedId];
      if (attentionLogId) delete next[attentionLogId];
      return next;
    });
    setRefreshTick((t) => t + 1);
    onSaveToast('Saved to Saved Q&A! Will auto-fill next time.');
  };

  const handleUpdateSavedQa = async (key: string, questionLabel: string) => {
    const trimmed = editValue.trim();
    if (!trimmed) return;
    QuestionMemoryBank.getInstance().addOrUpdateEntry(questionLabel, trimmed, 'user', 1.0);
    getScopedQuestionMemory(persona).addOrUpdateEntry(questionLabel, trimmed, 'user', 1.0);
    setPersona((prev) => ({
      ...prev,
      verifiedScreeningAnswers: {
        ...(prev.verifiedScreeningAnswers || {}),
        [questionLabel]: trimmed,
      },
    }));
    if (user?.uid) {
      await FirebaseCloudSync.saveQuestionMemory(questionLabel, trimmed, user.uid);
    }
    setEditingKey(null);
    setEditValue('');
    setRefreshTick((t) => t + 1);
    onSaveToast('Updated saved answer');
  };

  const handleDeleteSavedQa = (key: string, questionLabel: string) => {
    QuestionMemoryBank.getInstance().deleteEntry(key);
    QuestionMemoryBank.getInstance().deleteEntry(questionLabel);
    getScopedQuestionMemory(persona).deleteEntry(key);
    getScopedQuestionMemory(persona).deleteEntry(questionLabel);
    setPersona((prev) => {
      const nextMap = { ...(prev.verifiedScreeningAnswers || {}) };
      delete nextMap[questionLabel];
      delete nextMap[key];
      return { ...prev, verifiedScreeningAnswers: nextMap };
    });
    if (editingKey === key) {
      setEditingKey(null);
      setEditValue('');
    }
    setRefreshTick((t) => t + 1);
    onSaveToast('Deleted saved Q&A');
  };

  const handleClearMemory = () => {
    QuestionMemoryBank.getInstance().clear();
    getScopedQuestionMemory(persona).clear();
    setEditingKey(null);
    setEditValue('');
    setRefreshTick((t) => t + 1);
    onSaveToast('Cleared saved answers');
  };

  const attentionCount = unanswered.length + attentionLogs.length;
  const appliedCount = submittedLogs.length + alerts.length;

  return (
    <div
      ref={scrollRef}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="mobile-liquid-stage min-h-full w-full overflow-y-auto pb-24"
    >
      {/* Pull-to-refresh indicator */}
      {(pullDistance > 6 || isRefreshing) && (
        <div
          className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 overflow-hidden transition-all duration-150"
          style={{ height: isRefreshing ? 44 : Math.round(pullDistance) }}
        >
          <RefreshCw size={14} className={isRefreshing ? 'animate-spin text-sky-600' : ''} />
          <span>
            {isRefreshing
              ? 'Refreshing alerts...'
              : pullDistance >= 52
              ? 'Release to refresh'
              : 'Pull down to refresh'}
          </span>
        </div>
      )}

      <header className="px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Alerts</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Pull from top to refresh • Applied Q&As</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Refresh alerts"
            onClick={() => void handleRefresh()}
            className="p-2 rounded-full bg-white/85 dark:bg-white/10 border border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-200 active:scale-95 transition cursor-pointer"
          >
            <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={onOpenFullRecovery}
            className="px-3.5 py-2 rounded-full bg-white/85 dark:bg-white/10 border border-slate-200 dark:border-white/15 text-xs font-semibold text-slate-800 dark:text-slate-100 active:scale-95 transition cursor-pointer"
          >
            History
          </button>
        </div>
      </header>

      <div className="px-4 max-w-md mx-auto flex flex-col gap-3.5">
        {/* Clean 3-category selector */}
        <div
          data-glass
          className="liquid-crystal-card grid grid-cols-3 gap-1 p-1 rounded-2xl"
          role="tablist"
          aria-label="Alerts categories"
        >
          {(
            [
              { id: 'attention', label: 'To Answer', count: attentionCount },
              { id: 'applied', label: 'Applied', count: appliedCount },
              { id: 'memory', label: 'Saved Q&A', count: memoryEntries.length },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`min-h-[38px] px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <span className="truncate">{item.label}</span>
                {item.count > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none tabular-nums ${
                      active
                        ? 'bg-white/20 text-white dark:bg-slate-900/15 dark:text-slate-950'
                        : 'bg-slate-200/80 text-slate-700 dark:bg-white/15 dark:text-slate-200'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Category 1: To Answer */}
        {tab === 'attention' && (
          <section className="flex flex-col gap-3">
            {unanswered.map((uq) => (
              <div
                key={uq.id}
                data-glass
                className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3 border border-amber-300/70 dark:border-amber-500/35"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-block mb-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      Needs Answer
                    </span>
                    <p className="text-[13px] font-semibold text-slate-900 dark:text-white leading-snug">
                      {uq.question}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {uq.companyName || uq.platform}
                      {uq.jobTitle ? ` • ${uq.jobTitle}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss question"
                    onClick={() => unansweredQuestionsStore.dismiss(uq.id)}
                    className="p-1.5 -mr-1 -mt-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer shrink-0"
                  >
                    <X size={15} />
                  </button>
                </div>

                {uq.options && uq.options.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {uq.options.slice(0, 6).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDraftAnswers((prev) => ({ ...prev, [uq.id]: opt }))}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition ${
                          draftAnswers[uq.id] === opt
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                            : 'bg-white/85 dark:bg-white/10 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/15'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Type your answer..."
                    value={draftAnswers[uq.id] || ''}
                    onChange={(e) =>
                      setDraftAnswers((prev) => ({ ...prev, [uq.id]: e.target.value }))
                    }
                    className="liquid-glass-input flex-1 min-h-[44px] rounded-xl px-3.5 py-2.5 text-[13px]"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveAnswer(uq.question, draftAnswers[uq.id] || '', uq.id)}
                    className="obsidian-cta min-h-[44px] px-4 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
                  >
                    Save
                  </button>
                </div>
              </div>
            ))}

            {attentionLogs.slice(0, 20).map((item) => {
              const questionKey = item.details || item.jobTitle || item.id;
              return (
                <div key={item.id} data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-block mb-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                        Needs Review
                      </span>
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                        {item.jobTitle || 'Needs Review'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.companyName || item.portal}
                      </p>
                    </div>
                    <AlertCircle size={17} className="text-amber-500 shrink-0 mt-0.5" />
                  </div>
                  {item.details && (
                    <p className="text-xs text-slate-700 dark:text-slate-200 bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-500/30 rounded-xl px-3 py-2">
                      {item.details}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Add answer to save..."
                      value={draftAnswers[item.id] || ''}
                      onChange={(e) =>
                        setDraftAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      className="liquid-glass-input flex-1 min-h-[44px] rounded-xl px-3.5 py-2.5 text-[13px]"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveAnswer(questionKey, draftAnswers[item.id] || '', undefined, item.id)}
                      className="obsidian-cta min-h-[44px] px-4 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
                    >
                      Save
                    </button>
                  </div>
                </div>
              );
            })}

            {unanswered.length === 0 && attentionLogs.length === 0 && (
              <div data-glass className="liquid-crystal-card rounded-2xl p-7 text-center">
                <p className="text-sm font-semibold text-slate-800 dark:text-white">All caught up</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Answered questions vanish from here and appear in Saved Q&A automatically.
                </p>
              </div>
            )}
          </section>
        )}

        {/* Category 2: Applied (Expandable Q&A Dropdown per Application) */}
        {tab === 'applied' && (
          <section className="flex flex-col gap-2.5">
            {submittedLogs.length === 0 && alerts.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-7 text-center">
                <p className="text-sm font-semibold text-slate-800 dark:text-white">No applications yet</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Tap any applied job here later to view every question and what AI answered.
                </p>
              </div>
            ) : (
              <>
                {submittedLogs.length > 0 && (
                  <div className="flex items-center justify-between px-1 pt-0.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Applied Jobs ({submittedLogs.length})
                    </span>
                    <span className="text-[11px] text-slate-400">Tap to view AI Q&amp;A</span>
                  </div>
                )}

                {submittedLogs.slice(0, 35).map((item) => {
                  const isOpen = expandedAppliedId === item.id;
                  const qaPairs = matchAppliedQaPairs(item, qaLogs, evidenceList);
                  return (
                    <div
                      key={item.id}
                      data-glass
                      className="liquid-crystal-card rounded-2xl overflow-hidden transition"
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setExpandedAppliedId(isOpen ? null : item.id)}
                        className="w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                              {item.jobTitle || 'Submitted Application'}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {item.companyName || item.portal} • {item.portal} •{' '}
                              {new Date(item.timestamp).toLocaleDateString()}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {qaPairs.length > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-50 text-sky-700 border border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-500/30">
                              {qaPairs.length} Q&amp;A
                            </span>
                          )}
                          <ChevronDown
                            size={16}
                            className={`text-slate-400 transition-transform duration-200 ${
                              isOpen ? 'rotate-180 text-slate-700 dark:text-white' : ''
                            }`}
                          />
                        </div>
                      </button>

                      {isOpen && (
                        <div className="px-3.5 pb-3.5 pt-1 border-t border-slate-200/70 dark:border-white/10 flex flex-col gap-2">
                          {item.submissionEvidence && (
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-50/75 dark:bg-emerald-950/30 rounded-xl px-2.5 py-1.5">
                              ✓ {item.submissionEvidence}
                            </p>
                          )}
                          {qaPairs.length > 0 ? (
                            qaPairs.map((pair, idx) => (
                              <div
                                key={`${item.id}_qa_${idx}`}
                                className="rounded-xl bg-white/75 dark:bg-white/5 border border-slate-200/75 dark:border-white/10 px-3 py-2 flex flex-col gap-1"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-[11.5px] font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                                    {pair.question}
                                  </p>
                                  <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-bold bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300 shrink-0">
                                    {sourceLabel(pair.source)}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                  {pair.answer || '—'}
                                </p>
                              </div>
                            ))
                          ) : (
                            <p className="text-[11.5px] text-slate-500 dark:text-slate-400 px-1 py-1">
                              Submitted using your saved profile &amp; resume ({item.fieldsFilled || 0} fields filled).
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {alerts.length > 0 && (
                  <>
                    <div className="flex items-center justify-between px-1 pt-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Invites &amp; Activity ({alerts.length})
                      </span>
                    </div>
                    {alerts.slice(0, 15).map((alert) => (
                      <div key={alert.id} data-glass className="liquid-crystal-card rounded-2xl p-3.5 flex flex-col gap-1">
                        <p className="text-[13px] font-semibold text-slate-900 dark:text-white">{alert.title}</p>
                        <p className="text-xs text-slate-600 dark:text-slate-300">{alert.description}</p>
                        <span className="text-[10.5px] text-slate-400">
                          {new Date(alert.timestamp).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </>
            )}
          </section>
        )}

        {/* Category 3: Saved Q&A (Editable Inline Later!) */}
        {tab === 'memory' && (
          <section className="flex flex-col gap-3">
            <input
              type="search"
              placeholder="Search saved Q&As..."
              value={memorySearch}
              onChange={(e) => setMemorySearch(e.target.value)}
              className="liquid-glass-input min-h-[44px] rounded-2xl px-4 py-2.5 text-[13px] text-slate-900 dark:text-white"
            />
            {memoryEntries.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-7 text-center">
                <Database size={18} className="mx-auto mb-2 text-slate-400" />
                <p className="text-sm font-semibold text-slate-800 dark:text-white">No saved answers yet</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Answers you save in To Answer or during applications appear here so you can edit them anytime.
                </p>
              </div>
            ) : (
              memoryEntries.map(({ key, entry }) => {
                const questionLabel = entry.rawQuestion || key;
                const isEditing = editingKey === key;
                return (
                  <div key={key} data-glass className="liquid-crystal-card rounded-2xl p-3.5 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-slate-900 dark:text-white leading-snug">
                          {questionLabel}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={`Edit answer for ${questionLabel}`}
                          onClick={() => {
                            if (isEditing) {
                              setEditingKey(null);
                              setEditValue('');
                            } else {
                              setEditingKey(key);
                              setEditValue(entry.answer);
                            }
                          }}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          {isEditing ? <X size={14} /> : <Pencil size={14} />}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete saved answer for ${questionLabel}`}
                          onClick={() => handleDeleteSavedQa(key, questionLabel)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          placeholder="Enter updated answer..."
                          className="liquid-glass-input flex-1 min-h-[40px] rounded-xl px-3 py-2 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void handleUpdateSavedQa(key, questionLabel)}
                          className="obsidian-cta min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Check size={13} />
                          <span>Save</span>
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-700 dark:text-slate-200 bg-slate-100/80 dark:bg-white/10 rounded-xl px-3 py-2">
                        {entry.answer}
                      </p>
                    )}
                  </div>
                );
              })
            )}
            {memoryEntries.length > 0 && (
              <button
                type="button"
                onClick={handleClearMemory}
                className="min-h-[42px] rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={14} />
                <span>Clear all saved Q&amp;As</span>
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
