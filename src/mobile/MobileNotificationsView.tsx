import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Database, Trash2, X } from 'lucide-react';
import type { PersonaData } from '../types';
import { ApplicationLogger, type ApplicationLogRecord } from '../agent/tracker/applicationLogger';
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

export const MobileNotificationsView: React.FC<MobileNotificationsViewProps> = ({
  persona,
  setPersona,
  onSaveToast,
  onOpenFullRecovery,
}) => {
  const { user } = useAuth();
  const [tab, setTab] = useState<NotificationTab>('attention');
  const [logs, setLogs] = useState<ApplicationLogRecord[]>(() => ApplicationLogger.getLogs());
  const [unanswered, setUnanswered] = useState<UnansweredQuestionItem[]>(() => unansweredQuestionsStore.getPending());
  const [alerts, setAlerts] = useState<CommunityNotification[]>(() => communityNotificationStore.getNotifications());
  const [memorySearch, setMemorySearch] = useState('');
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const unsubLogs = ApplicationLogger.subscribe(setLogs);
    const unsubUnanswered = unansweredQuestionsStore.subscribe((items) =>
      setUnanswered(items.filter((i) => !i.resolved))
    );
    const unsubAlerts = communityNotificationStore.subscribe(setAlerts);
    return () => {
      unsubLogs();
      unsubUnanswered();
      unsubAlerts();
    };
  }, []);

  const memoryEntries = useMemo(() => {
    void refreshTick;
    const globalBank = QuestionMemoryBank.getInstance();
    const scopedBank = getScopedQuestionMemory(persona);
    const mergedMap = new Map<string, { key: string; entry: ReturnType<QuestionMemoryBank['getAllEntries']>[number]['entry'] }>();
    for (const item of [...scopedBank.getAllEntries(), ...globalBank.getAllEntries()]) {
      mergedMap.set(item.key, item);
    }
    const all = Array.from(mergedMap.values());
    if (!memorySearch.trim()) return all.slice(0, 60);
    const q = memorySearch.toLowerCase();
    return all
      .filter((item) => (item.entry.rawQuestion || item.key).toLowerCase().includes(q) || item.entry.answer.toLowerCase().includes(q))
      .slice(0, 60);
  }, [persona, memorySearch, refreshTick]);

  const attentionLogs = useMemo(
    () => logs.filter((l) => l.status === 'PARTIAL' || l.status === 'FAILED'),
    [logs]
  );

  const submittedLogs = useMemo(
    () => logs.filter((l) => l.status === 'SUCCESS'),
    [logs]
  );

  const handleSaveAnswer = async (question: string, answer: string, resolvedId?: string) => {
    const trimmed = answer.trim();
    if (!trimmed) return;
    QuestionMemoryBank.getInstance().addOrUpdateEntry(question, trimmed, 'user', 1.0);
    getScopedQuestionMemory(persona).addOrUpdateEntry(question, trimmed, 'user', 1.0);
    unansweredQuestionsStore.markResolved(resolvedId || question, trimmed);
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
      return next;
    });
    setRefreshTick((t) => t + 1);
    onSaveToast('Saved! Cosmic Apply will reuse this answer next time.');
  };

  const handleClearMemory = () => {
    QuestionMemoryBank.getInstance().clear();
    getScopedQuestionMemory(persona).clear();
    setRefreshTick((t) => t + 1);
    onSaveToast('Cleared saved answers');
  };

  const attentionCount = unanswered.length + attentionLogs.length;
  const appliedCount = submittedLogs.length + alerts.length;

  return (
    <div className="mobile-liquid-stage min-h-full w-full overflow-y-auto pb-24">
      <header className="px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Alerts</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Questions, applied jobs, and saved answers</p>
        </div>
        <button
          type="button"
          onClick={onOpenFullRecovery}
          className="px-3.5 py-2 rounded-full bg-white/85 dark:bg-white/10 border border-slate-200 dark:border-white/15 text-xs font-semibold text-slate-800 dark:text-slate-100 active:scale-95 transition cursor-pointer"
        >
          History
        </button>
      </header>

      <div className="px-4 max-w-md mx-auto flex flex-col gap-3.5">
        {/* Single clean 3-tab segmented pill bar */}
        <div
          data-glass
          className="liquid-crystal-card grid grid-cols-3 gap-1 p-1 rounded-2xl"
          role="tablist"
          aria-label="Alerts sections"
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
                      placeholder="Add answer to remember..."
                      value={draftAnswers[item.id] || ''}
                      onChange={(e) =>
                        setDraftAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      className="liquid-glass-input flex-1 min-h-[44px] rounded-xl px-3.5 py-2.5 text-[13px]"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveAnswer(questionKey, draftAnswers[item.id] || '')}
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
                  Skipped job questions will show up here so you can answer them once.
                </p>
              </div>
            )}
          </section>
        )}

        {tab === 'applied' && (
          <section className="flex flex-col gap-2.5">
            {submittedLogs.length === 0 && alerts.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-7 text-center">
                <p className="text-sm font-semibold text-slate-800 dark:text-white">No applications yet</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Submitted jobs and invite links appear here automatically.
                </p>
              </div>
            ) : (
              <>
                {submittedLogs.slice(0, 25).map((item) => (
                  <div
                    key={item.id}
                    data-glass
                    className="liquid-crystal-card rounded-2xl p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                        {item.jobTitle || 'Submitted Application'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {item.companyName || item.portal} • {new Date(item.timestamp).toLocaleDateString()}
                      </p>
                    </div>
                    <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
                  </div>
                ))}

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
          </section>
        )}

        {tab === 'memory' && (
          <section className="flex flex-col gap-3">
            <input
              type="search"
              placeholder="Search saved answers..."
              value={memorySearch}
              onChange={(e) => setMemorySearch(e.target.value)}
              className="liquid-glass-input min-h-[44px] rounded-2xl px-4 py-2.5 text-[13px] text-slate-900 dark:text-white"
            />
            {memoryEntries.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-7 text-center">
                <Database size={18} className="mx-auto mb-2 text-slate-400" />
                <p className="text-sm font-semibold text-slate-800 dark:text-white">No saved answers yet</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Your saved answers help Cosmic Apply fill forms automatically.
                </p>
              </div>
            ) : (
              memoryEntries.map(({ key, entry }) => (
                <div key={key} data-glass className="liquid-crystal-card rounded-2xl p-3.5 flex flex-col gap-1.5">
                  <p className="text-[13px] font-semibold text-slate-900 dark:text-white">
                    {entry.rawQuestion || key}
                  </p>
                  <p className="text-xs text-slate-700 dark:text-slate-200 bg-slate-100/80 dark:bg-white/10 rounded-xl px-3 py-2">
                    {entry.answer}
                  </p>
                </div>
              ))
            )}
            {memoryEntries.length > 0 && (
              <button
                type="button"
                onClick={handleClearMemory}
                className="min-h-[42px] rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={14} />
                <span>Clear saved answers</span>
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
