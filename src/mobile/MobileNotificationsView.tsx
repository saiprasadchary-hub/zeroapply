import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Database, Bell, Trash2, Save, X, Sparkles } from 'lucide-react';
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

type NotificationTab = 'attention' | 'proofs' | 'memory' | 'alerts';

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
    onSaveToast('Saved! Cosmic Apply will answer this automatically next time.');
  };

  const handleClearMemory = () => {
    QuestionMemoryBank.getInstance().clear();
    getScopedQuestionMemory(persona).clear();
    setRefreshTick((t) => t + 1);
    onSaveToast('Cleared saved Q&A memory');
  };

  return (
    <div className="mobile-liquid-stage min-h-full w-full overflow-y-auto pb-24">
      <header className="px-4 pt-4 pb-3 flex items-center justify-between max-w-md mx-auto">
        <div>
          <h1 className="text-base font-bold text-[#09090B]">Notifications &amp; Memory</h1>
          <p className="font-mono text-[11px] text-slate-600">Recovery • Proofs • Learned Q&amp;A</p>
        </div>
        <button
          type="button"
          onClick={onOpenFullRecovery}
          data-glass className="liquid-crystal-card px-3 py-1.5 rounded-full text-[11px] font-bold text-slate-800 cursor-pointer"
        >
          Full Audit
        </button>
      </header>

      <div className="px-4 max-w-md mx-auto flex flex-col gap-3">
        {/* Filter Pills */}
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: 'attention', label: `Needs Attention (${unanswered.length + attentionLogs.length})` },
              { id: 'proofs', label: `Proofs (${submittedLogs.length})` },
              { id: 'memory', label: `Q&A (${memoryEntries.length})` },
              { id: 'alerts', label: `Alerts (${alerts.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-2 rounded-full text-[11px] font-bold text-center cursor-pointer ${
                tab === item.id
                  ? 'bg-[#0F172A] text-white'
                  : 'liquid-crystal-card text-slate-700'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'attention' && (
          <section className="flex flex-col gap-2.5">
            {unanswered.length > 0 && (
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between px-1">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-800">
                    <Sparkles size={13} className="text-amber-600" />
                    Teach Cosmic Apply ({unanswered.length} Skipped Question{unanswered.length === 1 ? '' : 's'})
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">Auto-answers next jobs</span>
                </div>
                {unanswered.map((uq) => (
                  <div key={uq.id} data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5 border border-amber-300/80">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 leading-snug">{uq.question}</p>
                        <p className="text-[11px] text-slate-600 truncate mt-0.5">
                          {uq.jobTitle} • {uq.companyName} ({uq.platform})
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label="Dismiss question"
                        onClick={() => unansweredQuestionsStore.dismiss(uq.id)}
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {uq.reason && (
                      <p className="text-[11px] text-amber-900 bg-amber-50/90 border border-amber-200 rounded-xl px-2.5 py-1.5">
                        {uq.reason}
                      </p>
                    )}
                    {uq.options && uq.options.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {uq.options.slice(0, 6).map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setDraftAnswers((prev) => ({ ...prev, [uq.id]: opt }))}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition ${
                              draftAnswers[uq.id] === opt
                                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                : 'bg-white/80 text-slate-700 border-slate-300'
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        placeholder="Type full answer (e.g. Kammari sai prasad chary)..."
                        value={draftAnswers[uq.id] || ''}
                        onChange={(e) =>
                          setDraftAnswers((prev) => ({ ...prev, [uq.id]: e.target.value }))
                        }
                        className="liquid-glass-input flex-1 rounded-xl px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveAnswer(uq.question, draftAnswers[uq.id] || '', uq.id)}
                        className="obsidian-cta px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Save size={12} />
                        <span>Teach AI</span>
                      </button>
                    </div>
                    <p className="text-[10px] text-slate-500">
                      Tip: Save full details once — Cosmic Apply auto-extracts parts like Last Name or City when needed.
                    </p>
                  </div>
                ))}
              </div>
            )}

            {unanswered.length === 0 && attentionLogs.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-6 text-center text-xs text-slate-600">
                No skipped questions or paused applications. Everything is running cleanly.
              </div>
            ) : (
              attentionLogs.slice(0, 20).map((item) => {
                const questionKey = item.details || item.jobTitle || item.id;
                return (
                  <div key={item.id} data-glass className="liquid-crystal-card rounded-2xl p-4 flex flex-col gap-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {item.jobTitle || 'Paused Application'}
                        </p>
                        <p className="text-[11px] text-slate-600 truncate">
                          {item.companyName || item.portal}
                        </p>
                      </div>
                      <AlertCircle size={16} className="text-amber-600 shrink-0" />
                    </div>
                    {item.details && (
                      <p className="text-[11px] text-slate-700 bg-amber-50/80 border border-amber-200 rounded-xl p-2">
                        {item.details}
                      </p>
                    )}
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        placeholder="Provide verified answer to remember..."
                        value={draftAnswers[item.id] || ''}
                        onChange={(e) =>
                          setDraftAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        className="liquid-glass-input flex-1 rounded-xl px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveAnswer(questionKey, draftAnswers[item.id] || '')}
                        className="obsidian-cta px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Save size={12} />
                        <span>Save</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </section>
        )}

        {tab === 'proofs' && (
          <section className="flex flex-col gap-2.5">
            {submittedLogs.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-6 text-center text-xs text-slate-600">
                No submitted applications recorded yet.
              </div>
            ) : (
              submittedLogs.slice(0, 25).map((item) => (
                <div
                  key={item.id}
                  data-glass className="liquid-crystal-card rounded-2xl p-3.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {item.jobTitle || 'Submitted Application'}
                    </p>
                    <p className="text-[11px] text-slate-600 truncate">
                      {item.companyName || item.portal} • {new Date(item.timestamp).toLocaleString()}
                    </p>
                  </div>
                  <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                </div>
              ))
            )}
          </section>
        )}

        {tab === 'memory' && (
          <section className="flex flex-col gap-2.5">
            <input
              type="search"
              placeholder="Search saved Q&A memory..."
              value={memorySearch}
              onChange={(e) => setMemorySearch(e.target.value)}
              className="liquid-glass-input rounded-full px-3.5 py-2 text-xs text-slate-900"
            />
            {memoryEntries.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-6 text-center text-xs text-slate-600">
                <Database size={18} className="mx-auto mb-1.5 text-slate-400" />
                No matching learned Q&amp;A entries.
              </div>
            ) : (
              memoryEntries.map(({ key, entry }) => (
                <div key={key} data-glass className="liquid-crystal-card rounded-2xl p-3.5 flex flex-col gap-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900">{entry.rawQuestion || key}</p>
                  </div>
                  <p className="text-xs text-slate-700 bg-white/80 rounded-xl px-2.5 py-1.5 border border-slate-200/80">
                    {entry.answer}
                  </p>
                  <span className="font-mono text-[10px] text-slate-500">
                    Source: {entry.source} • {(entry.confidence * 100).toFixed(0)}%
                  </span>
                </div>
              ))
            )}
            {memoryEntries.length > 0 && (
              <button
                type="button"
                onClick={handleClearMemory}
                className="py-2 rounded-full bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={13} />
                <span>Clear Q&amp;A Memory</span>
              </button>
            )}
          </section>
        )}

        {tab === 'alerts' && (
          <section className="flex flex-col gap-2.5">
            {alerts.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-6 text-center text-xs text-slate-600">
                <Bell size={18} className="mx-auto mb-1.5 text-slate-400" />
                No system or community notifications.
              </div>
            ) : (
              alerts.slice(0, 20).map((alert) => (
                <div key={alert.id} data-glass className="liquid-crystal-card rounded-2xl p-3.5 flex flex-col gap-1">
                  <p className="text-xs font-bold text-slate-900">{alert.title}</p>
                  <p className="text-[11px] text-slate-600">{alert.description}</p>
                  <span className="font-mono text-[10px] text-slate-400">
                    {new Date(alert.timestamp).toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </section>
        )}
      </div>
    </div>
  );
};
