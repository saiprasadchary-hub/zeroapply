import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Database, Bell, Trash2, Save } from 'lucide-react';
import type { PersonaData } from '../types';
import { ApplicationLogger, type ApplicationLogRecord } from '../agent/tracker/applicationLogger';
import { getScopedQuestionMemory } from '../agent/memory/scopedQuestionMemory';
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
  const [alerts, setAlerts] = useState<CommunityNotification[]>(() => communityNotificationStore.getNotifications());
  const [memorySearch, setMemorySearch] = useState('');
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const unsubLogs = ApplicationLogger.subscribe(setLogs);
    const unsubAlerts = communityNotificationStore.subscribe(setAlerts);
    return () => {
      unsubLogs();
      unsubAlerts();
    };
  }, []);

  const memoryEntries = useMemo(() => {
    void refreshTick;
    const bank = getScopedQuestionMemory(persona);
    const all = bank.getAllEntries();
    if (!memorySearch.trim()) return all.slice(0, 40);
    const q = memorySearch.toLowerCase();
    return all
      .filter((item) => (item.entry.rawQuestion || item.key).toLowerCase().includes(q) || item.entry.answer.toLowerCase().includes(q))
      .slice(0, 40);
  }, [persona, memorySearch, refreshTick]);

  const attentionLogs = useMemo(
    () => logs.filter((l) => l.status === 'PARTIAL' || l.status === 'FAILED'),
    [logs]
  );

  const submittedLogs = useMemo(
    () => logs.filter((l) => l.status === 'SUCCESS'),
    [logs]
  );

  const handleSaveAnswer = async (question: string, answer: string) => {
    const trimmed = answer.trim();
    if (!trimmed) return;
    const bank = getScopedQuestionMemory(persona);
    bank.addOrUpdateEntry(question, trimmed, 'user', 1.0);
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
    setRefreshTick((t) => t + 1);
    onSaveToast('Saved answer to Q&A Memory');
  };

  const handleClearMemory = () => {
    const bank = getScopedQuestionMemory(persona);
    bank.clear();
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
              { id: 'attention', label: `Needs Attention (${attentionLogs.length})` },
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
            {attentionLogs.length === 0 ? (
              <div data-glass className="liquid-crystal-card rounded-2xl p-6 text-center text-xs text-slate-600">
                No paused applications. Everything is running cleanly.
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
