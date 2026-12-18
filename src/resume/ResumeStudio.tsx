import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import type { PersonaData } from '../types';
import type { ResumeDocument, ResumeTemplateId } from './types';
import {
  DEFAULT_RESUME_DOCUMENT,
  resumeToPlainText,
  resumeToPersona,
  personaToResume,
  exportResumeJson,
  importResumeJson,
} from './exportUtils';
import { calculateAtsScore } from '../ats/atsScorer';
import type { AtsScoreResult } from '../ats/types';
import { exportResumeToDocx } from './docxExporter';
import { autoFixAndNormalizeResume } from './resumeAutoFixer';
import {
  getSavedResumeVersions,
  saveResumeVersion,
  deleteResumeVersion,
  replaceSavedResumeVersions,
  type SavedResumeVersion,
} from './versionManager';
import { HarvardClassic } from './templates/HarvardClassic';
import { ModernTech } from './templates/ModernTech';
import { ExecutiveMinimal } from './templates/ExecutiveMinimal';
import { CompactCrisp } from './templates/CompactCrisp';
import { EditorialClean } from './templates/EditorialClean';
import { DocumentCanvas } from './documentEditor/DocumentCanvas';
import { CustomSectionBuilder } from './tools/CustomSectionBuilder';
import { exportResumeToLatex } from './exporters/latexExporter';
import { exportResumeToPlainText } from './exporters/plainTextExporter';
import {
  Sparkles,
  Printer,
  Copy,
  Download,
  Upload,
  RefreshCw,
  Plus,
  Trash2,
  ChevronDown,
  FileText,
  Briefcase,
  GraduationCap,
  Code,
  ZoomIn,
  ZoomOut,
  Sliders,
  Edit3,
  Undo2,
  Redo2,
  FileDown,
  Wand2,
  Bookmark,
  PlusCircle,
  User,
  Maximize2,
  CheckCheck,
  ArrowRight,
  Eye,
  Palette,
  X,
} from 'lucide-react';
import { FirebaseCloudSync } from '../services/firebase/cloudSyncService';
import { getSecureItem, setSecureItem } from '../services/secureStorage';
import { useAuth } from '../auth/AuthContext';
import { abortEmbeddedLlm, generateWebLlmResponse, initWebLlmEngine } from '../agent/llm/webLlmEngine';
import { checkOllamaHealth, ollamaClient } from '../agent/localLlm/ollamaClient';

const STORAGE_KEY = 'zeroapply_ats_resume_studio_document';

const RESUME_TEMPLATES: Array<{
  id: ResumeTemplateId;
  name: string;
  shortLabel: string;
  tagline: string;
  align: 'center' | 'left' | 'band';
  defaultAccent: string;
}> = [
  {
    id: 'harvard',
    name: 'Harvard Classic',
    shortLabel: 'Harvard',
    tagline: 'Centered classic ATS format for engineering & finance',
    align: 'center',
    defaultAccent: '#0f172a',
  },
  {
    id: 'modern',
    name: 'Modern Tech',
    shortLabel: 'Modern',
    tagline: 'Left accent markers & bold skill pills for software roles',
    align: 'left',
    defaultAccent: '#0891b2',
  },
  {
    id: 'executive',
    name: 'Executive Minimal',
    shortLabel: 'Executive',
    tagline: 'Clean Swiss headings tailored for leadership & product',
    align: 'center',
    defaultAccent: '#334155',
  },
  {
    id: 'compact',
    name: 'Crisp 1-Page ATS',
    shortLabel: 'Crisp',
    tagline: 'High-density left header designed to fit everything cleanly',
    align: 'left',
    defaultAccent: '#059669',
  },
  {
    id: 'editorial',
    name: 'Clean Studio',
    shortLabel: 'Studio',
    tagline: 'Refined top accent stripe with soft header card',
    align: 'band',
    defaultAccent: '#4f46e5',
  },
];

const THEME_ACCENT_SWATCHES = [
  { label: 'Obsidian', color: '#0f172a' },
  { label: 'Cobalt', color: '#2563eb' },
  { label: 'Teal', color: '#0891b2' },
  { label: 'Emerald', color: '#059669' },
  { label: 'Indigo', color: '#4f46e5' },
  { label: 'Rose', color: '#be123c' },
];

interface ResumeStudioProps {
  active?: boolean;
  persona: PersonaData;
  onSaveToast: (msg: string) => void;
  onUpdatePersona?: (p: PersonaData) => void;
}

const isDocumentMeaningfullyPopulated = (doc: ResumeDocument | null | undefined): boolean => {
  if (!doc || !doc.contact) return false;
  const hasName = Boolean(doc.contact.fullName && doc.contact.fullName.trim() && doc.contact.fullName.toLowerCase() !== 'candidate name');
  const hasExp = Boolean(doc.experience && doc.experience.length > 0);
  const hasSummary = Boolean(doc.summary && doc.summary.trim());
  const hasSkills = Boolean(
    doc.skills &&
    ((doc.skills.languages && doc.skills.languages.length > 0) ||
     (doc.skills.frontend && doc.skills.frontend.length > 0) ||
     (doc.skills.backend && doc.skills.backend.length > 0) ||
     (doc.skills.databases && doc.skills.databases.length > 0) ||
     (doc.skills.cloudDevops && doc.skills.cloudDevops.length > 0) ||
     (doc.skills.custom && doc.skills.custom.length > 0))
  );
  return hasName || hasExp || hasSummary || hasSkills;
};

export const ResumeStudio: React.FC<ResumeStudioProps> = ({
  persona,
  active = true,
  onSaveToast,
  onUpdatePersona: _onUpdatePersona,
}) => {
  const { user } = useAuth();
  const [cloudReady, setCloudReady] = useState(!user?.uid);
  const [document, setDocument] = useState<ResumeDocument>(() => {
    try {
      const saved = getSecureItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && isDocumentMeaningfullyPopulated(parsed)) {
          return parsed;
        }
      }
    } catch (error) {
      console.warn('Could not restore the saved resume document:', error);
    }
    const hasPersonaData = Boolean(
      persona.fullName?.trim() ||
      persona.experienceSummary?.trim() ||
      (persona.techStack && persona.techStack.length > 0)
    );
    if (hasPersonaData) {
      return personaToResume(persona);
    }
    return DEFAULT_RESUME_DOCUMENT;
  });

  const [activeSection, setActiveSection] = useState<
    | 'contact'
    | 'skills'
    | 'experience'
    | 'summary'
    | 'projects'
    | 'education'
    | 'settings'
    | 'custom_sections'
  >('contact');

  const [zoom, setZoom] = useState<number>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      const availableWidth = Math.max(280, window.innerWidth - 20);
      const fitZoom = Math.floor((availableWidth / 816) * 100);
      return Math.max(36, Math.min(fitZoom, 60));
    }
    return 100;
  });
  const userChangedZoomRef = useRef(false);
  const pinchStateRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const previewFrameRef = useRef<HTMLDivElement | null>(null);
  const paperBoxRef = useRef<HTMLDivElement | null>(null);
  const [paperNaturalHeight, setPaperNaturalHeight] = useState<number>(1056);
  const [mobileResumeSubTab, setMobileResumeSubTab] = useState<'editor' | 'preview'>('editor');
  const [isDocumentEditMode, setIsDocumentEditMode] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showAiEditModal, setShowAiEditModal] = useState(false);

  useEffect(() => {
    const closeOverlays = () => {
      setShowThemeModal(false);
      setShowAiEditModal(false);
      setShowExportMenu(false);
    };
    window.addEventListener('zeroapply_close_overlays', closeOverlays);
    return () => window.removeEventListener('zeroapply_close_overlays', closeOverlays);
  }, []);
  const [aiEditPrompt, setAiEditPrompt] = useState('');
  const [aiEditing, setAiEditing] = useState(false);
  const [aiEditError, setAiEditError] = useState<string | null>(null);

  const computeFitZoom = useCallback(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return 100;
    const frameW = previewFrameRef.current?.clientWidth || window.innerWidth;
    const w = frameW > 120 ? frameW : window.innerWidth;
    const fit = Math.floor(((w - 16) / 816) * 100);
    return Math.max(36, Math.min(fit, 62));
  }, []);

  const resetFitZoom = useCallback(() => {
    userChangedZoomRef.current = false;
    setZoom(computeFitZoom());
  }, [computeFitZoom]);

  useEffect(() => {
    const frame = previewFrameRef.current;
    if (!frame || typeof ResizeObserver === 'undefined') return;
    const syncFitZoom = () => {
      if (userChangedZoomRef.current || typeof window === 'undefined' || window.innerWidth >= 768) return;
      if (frame.clientWidth > 120) {
        setZoom(computeFitZoom());
      }
    };
    syncFitZoom();
    const ro = new ResizeObserver(syncFitZoom);
    ro.observe(frame);
    return () => ro.disconnect();
  }, [mobileResumeSubTab, computeFitZoom]);

  useEffect(() => {
    const box = paperBoxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const h = box.offsetHeight;
      if (h > 200) setPaperNaturalHeight(h);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [document, isDocumentEditMode, mobileResumeSubTab]);

  // 1-Click "Fit to 1 Page" Layout Optimizer
  const handleFitToOnePage = () => {
    setDocument((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      settings: {
        ...prev.settings,
        fontSize: 'compact',
        showSectionDividers: true,
      },
    }));
    onSaveToast('📐 Optimized typography & spacing to guarantee 1-page fit!');
  };

  // Multi-Version Resume Switcher State
  const [savedVersions, setSavedVersions] = useState<SavedResumeVersion[]>(() =>
    getSavedResumeVersions()
  );
  const [showVersionModal, setShowVersionModal] = useState(false);
  const [newVersionName, setNewVersionName] = useState('');

  // Undo / Redo History Stack
  const [history, setHistory] = useState<ResumeDocument[]>([document]);
  const [historyIdx, setHistoryIdx] = useState<number>(0);
  const historyIdxRef = useRef(historyIdx);
  historyIdxRef.current = historyIdx;
  const isUndoRedoRef = useRef(false);
  const migratedVersionsForUidRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user?.uid) {
      setCloudReady(true);
      return;
    }

    setCloudReady(false);
    const unsubscribeDocument = FirebaseCloudSync.subscribeToResumeDocument(user.uid, (cloudDocument) => {
      if (cloudDocument) {
        setDocument((current) => JSON.stringify(current) === JSON.stringify(cloudDocument) ? current : cloudDocument);
        setHistory([cloudDocument]);
        setHistoryIdx(0);
      }
      setCloudReady(true);
    });
    const unsubscribeVersions = FirebaseCloudSync.subscribeToResumeVersions(user.uid, (cloudVersions) => {
      if (cloudVersions.length > 0) {
        setSavedVersions(replaceSavedResumeVersions(cloudVersions));
      } else if (migratedVersionsForUidRef.current !== user.uid) {
        migratedVersionsForUidRef.current = user.uid;
        for (const localVersion of getSavedResumeVersions()) {
          void FirebaseCloudSync.saveResumeVersion(localVersion, user.uid);
        }
      }
    });
    return () => {
      unsubscribeDocument();
      unsubscribeVersions();
    };
  }, [user?.uid]);

  const handleUndo = useCallback(() => {
    if (historyIdx > 0) {
      const prevIdx = historyIdx - 1;
      const prevDoc = history[prevIdx];
      if (prevDoc) {
        isUndoRedoRef.current = true;
        setHistoryIdx(prevIdx);
        setDocument(prevDoc);
        onSaveToast('↩️ Reverted last edit');
      }
    }
  }, [historyIdx, history, onSaveToast]);

  const handleRedo = useCallback(() => {
    if (historyIdx < history.length - 1) {
      const nextIdx = historyIdx + 1;
      const nextDoc = history[nextIdx];
      if (nextDoc) {
        isUndoRedoRef.current = true;
        setHistoryIdx(nextIdx);
        setDocument(nextDoc);
        onSaveToast('↪️ Restored next edit');
      }
    }
  }, [historyIdx, history, onSaveToast]);

  // 1-Click Dealbreaker Auto-Fixer & Punctuation Normalizer
  const handleAutoFix = () => {
    const { document: fixedDoc, fixedCount } = autoFixAndNormalizeResume(document);
    setDocument(fixedDoc);
    onSaveToast(`✨ Auto-fixed & standardized ${fixedCount} bullet points, punctuation, & date formats!`);
  };

  // Save new resume version
  const handleSaveCurrentVersion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVersionName.trim()) return;
    const updated = saveResumeVersion(newVersionName, document);
    setSavedVersions(updated);
    setNewVersionName('');
    setShowVersionModal(false);
    onSaveToast(`💾 Saved version: "${newVersionName}"`);
  };

  // Load saved version
  const handleLoadVersion = (ver: SavedResumeVersion) => {
    isUndoRedoRef.current = true;
    setDocument(ver.document);
    setHistory([ver.document]);
    setHistoryIdx(0);
    setShowVersionModal(false);
    onSaveToast(`📂 Switched to version: "${ver.name}"`);
  };

  // Delete saved version
  const handleDeleteVersion = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = deleteResumeVersion(id);
    setSavedVersions(updated);
    onSaveToast('🗑️ Deleted resume version.');
  };

  // Keyboard shortcut listener for Ctrl+Z / Ctrl+Y
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't hijack if user is inside an input/textarea with its own undo
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) {
          e.preventDefault();
          handleRedo();
        } else {
          e.preventDefault();
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  // Real-time automatic persistence & history update
  useEffect(() => {
    try {
      setSecureItem(STORAGE_KEY, JSON.stringify(document));
      const cloudSaveTimer = setTimeout(() => {
        if (cloudReady && user?.uid) void FirebaseCloudSync.saveResumeDocument(document, user.uid);
      }, 1000);

      if (isUndoRedoRef.current) {
        isUndoRedoRef.current = false;
        return () => clearTimeout(cloudSaveTimer);
      }

      const curIdx = historyIdxRef.current;
      setHistory((prevHist) => {
        const currentItem = prevHist[curIdx];
        if (currentItem && JSON.stringify(currentItem) === JSON.stringify(document)) {
          return prevHist;
        }
        const sliced = prevHist.slice(0, curIdx + 1);
        const updated = [...sliced, document];
        if (updated.length > 50) {
          updated.shift();
        }
        return updated;
      });
      setHistoryIdx((prev) => Math.min(prev + 1, 49));
      return () => clearTimeout(cloudSaveTimer);
    } catch (e) {
      console.warn('Could not save resume studio document', e);
    }
  }, [cloudReady, document, user?.uid]);

  // Compute live ATS score on every change
  const liveAtsScore: AtsScoreResult = useMemo(() => {
    const virtualPersona = resumeToPersona(document);
    const plainText = resumeToPlainText(document);
    return calculateAtsScore(virtualPersona as PersonaData, plainText, virtualPersona.resumeChunks);
  }, [document]);

  // Import from active candidate profile
  const openAiEditModal = () => {
    setAiEditError(null);
    setShowAiEditModal(true);
    void initWebLlmEngine('review-start').catch(() => {});
  };

  const handleApplyAiResumeEdit = async (overridePrompt?: string) => {
    const instruction = (overridePrompt ?? aiEditPrompt).trim();
    if (!instruction || aiEditing) return;
    setAiEditing(true);
    setAiEditError(null);

    try {
      const wantsExp = /\b(experience|bullet|work|project|job|role|tailor|page|shrink|shorten|all|full|everything|rewrite)\b/i.test(
        instruction
      );
      const compactExp = wantsExp
        ? document.experience.slice(0, 3).map((e) => ({
            role: e.role,
            company: e.company,
            bullets: e.bullets.filter((b) => b.trim()).slice(0, 4),
          }))
        : [];
      const currentSkills = [
        ...(document.skills.languages || []),
        ...(document.skills.frontend || []),
        ...(document.skills.backend || []),
        ...(document.skills.databases || []),
        ...(document.skills.cloudDevops || []),
        ...(document.skills.tools || []),
      ].slice(0, 18);

      const sysPrompt =
        'You are Cosmic Apply Resume Editor. Edit the resume accurately and return ONLY valid JSON: ' +
        '{"summary":"...","experience":[{"role":"...","bullets":["..."]}],"addSkills":["..."]}. ' +
        'Include only changed fields. Keep bullets metric-driven and concise.';

      const userPrompt =
        `Request: ${instruction}\n` +
        `Title: ${document.contact.jobTitle || 'Software Engineer'}\n` +
        `Summary: ${document.summary || ''}\n` +
        `Skills: ${currentSkills.join(', ')}` +
        (compactExp.length > 0 ? `\nExperience: ${JSON.stringify(compactExp)}` : '');

      const targetTokens = wantsExp ? 460 : 220;
      let raw = '';
      try {
        raw = await generateWebLlmResponse(userPrompt, sysPrompt, 0.2, targetTokens);
      } catch (localErr) {
        const ollamaOnline = await checkOllamaHealth(1500).catch(() => false);
        if (ollamaOnline) {
          raw = await ollamaClient.generate(`${sysPrompt}\n\n${userPrompt}`);
        } else {
          throw localErr;
        }
      }

      const cleaned = (raw || '').trim();
      if (!cleaned) {
        throw new Error('Local AI returned an empty reply. Please try again.');
      }

      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      let updatedCount = 0;

      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]) as {
            summary?: string;
            experience?: Array<{ role?: string; bullets?: string[] }>;
            addSkills?: string[];
          };
          setDocument((prev) => {
            const next = { ...prev, updatedAt: Date.now() };
            if (typeof parsed.summary === 'string' && parsed.summary.trim().length > 15) {
              next.summary = parsed.summary.trim();
              updatedCount++;
            }
            if (Array.isArray(parsed.experience) && parsed.experience.length > 0 && prev.experience.length > 0) {
              next.experience = prev.experience.map((exp, idx) => {
                const patch = parsed.experience?.[idx];
                if (!patch) return exp;
                const cleanBullets = Array.isArray(patch.bullets)
                  ? patch.bullets.map((b) => String(b).replace(/^[-•*]\s*/, '').trim()).filter(Boolean)
                  : [];
                if (cleanBullets.length > 0) updatedCount++;
                return {
                  ...exp,
                  role: typeof patch.role === 'string' && patch.role.trim() ? patch.role.trim() : exp.role,
                  bullets: cleanBullets.length > 0 ? cleanBullets : exp.bullets,
                };
              });
            }
            if (Array.isArray(parsed.addSkills) && parsed.addSkills.length > 0) {
              const existingSet = new Set([
                ...(prev.skills.languages || []),
                ...(prev.skills.frontend || []),
                ...(prev.skills.backend || []),
                ...(prev.skills.databases || []),
                ...(prev.skills.cloudDevops || []),
                ...(prev.skills.tools || []),
                ...(prev.skills.custom || []),
              ].map((s) => s.toLowerCase()));
              const fresh = parsed.addSkills
                .map((s) => String(s).trim())
                .filter((s) => s && !existingSet.has(s.toLowerCase()));
              if (fresh.length > 0) {
                next.skills = {
                  ...prev.skills,
                  tools: [...(prev.skills.tools || []), ...fresh],
                };
                updatedCount++;
              }
            }
            return next;
          });
        } catch {
          // Fall through to plain text application below
        }
      }

      if (updatedCount === 0) {
        const plain = cleaned.replace(/^```[\w]*\n?|\n?```$/g, '').trim();
        const bulletLines = plain
          .split('\n')
          .map((l) => l.replace(/^[-•*]\s*/, '').trim())
          .filter((l) => l.length > 10);
        if (/bullet|experience|role|achievement|metric/i.test(instruction) && bulletLines.length >= 2 && document.experience.length > 0) {
          setDocument((prev) => ({
            ...prev,
            updatedAt: Date.now(),
            experience: prev.experience.map((exp, idx) => (idx === 0 ? { ...exp, bullets: bulletLines.slice(0, 6) } : exp)),
          }));
        } else {
          setDocument((prev) => ({
            ...prev,
            updatedAt: Date.now(),
            summary: plain.slice(0, 600),
          }));
        }
      }

      setAiEditPrompt('');
      setShowAiEditModal(false);
      onSaveToast('Updated resume with Local AI (tap Undo anytime)');
    } catch (err) {
      setAiEditError(err instanceof Error ? err.message : 'Local AI could not edit right now.');
    } finally {
      setAiEditing(false);
    }
  };

  const handleImportFromPersona = () => {
    if (confirm('Import data from your active candidate persona? This will populate the resume fields.')) {
      const imported = personaToResume(persona, document);
      setDocument(imported);
      onSaveToast('Imported attributes from active Candidate Persona.');
    }
  };

  // Load full ATS demo resume
  const handleLoadDemoResume = () => {
    if (confirm('Load the full ATS-optimized demo resume? This will populate all sections with a complete engineering demo profile.')) {
      setDocument({ ...DEFAULT_RESUME_DOCUMENT, updatedAt: Date.now() });
      onSaveToast('✨ Loaded full ATS-optimized demo resume!');
    }
  };

  // Copy plain text
  const handleCopyPlainText = () => {
    const text = resumeToPlainText(document);
    navigator.clipboard.writeText(text);
    onSaveToast('📋 Copied ATS plain text to clipboard!');
  };

  // Native Print / PDF Download
  const handlePrint = () => {
    window.print();
  };

  // JSON Import
  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const str = String(event.target?.result || '');
      const parsed = importResumeJson(str);
      if (parsed) {
        setDocument(parsed);
        onSaveToast('Resume loaded from JSON backup.');
      } else {
        onSaveToast('Invalid resume JSON file.');
      }
    };
    reader.readAsText(file);
  };

  // Update deep contact fields
  const updateContact = (field: keyof typeof document.contact, val: string) => {
    setDocument((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      contact: {
        ...prev.contact,
        [field]: val,
      },
    }));
  };

  // Add Experience
  const addExperience = () => {
    const newExp = {
      id: `exp_${Date.now()}`,
      company: '',
      role: '',
      location: '',
      startDate: '',
      endDate: '',
      current: true,
      bullets: [],
    };
    setDocument((prev) => ({
      ...prev,
      experience: [newExp, ...prev.experience],
      updatedAt: Date.now(),
    }));
  };

  // Delete Experience
  const deleteExperience = (id: string) => {
    setDocument((prev) => ({
      ...prev,
      experience: prev.experience.filter((e) => e.id !== id),
      updatedAt: Date.now(),
    }));
  };

  // Remove Skill
  const removeSkillFromCategory = (category: keyof typeof document.skills, skill: string) => {
    setDocument((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      skills: {
        ...prev.skills,
        [category]: prev.skills[category].filter((s) => s !== skill),
      },
    }));
  };

  // Render Template
  const activeTemplateMeta =
    RESUME_TEMPLATES.find((t) => t.id === document.settings.templateId) || RESUME_TEMPLATES[0];

  const renderThemePickerBody = (closeOnSelect: boolean) => (
    <div className="space-y-5">
      <div className="space-y-2.5">
        <div className="grid grid-cols-1 gap-2.5">
          {RESUME_TEMPLATES.map((tpl) => {
            const selected = document.settings.templateId === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setDocument((prev) => ({
                    ...prev,
                    updatedAt: Date.now(),
                    settings: {
                      ...prev.settings,
                      templateId: tpl.id,
                      accentColor: tpl.defaultAccent,
                    },
                  }));
                  onSaveToast(`Applied ${tpl.name} theme`);
                  if (closeOnSelect) {
                    setTimeout(() => setShowThemeModal(false), 140);
                  }
                }}
                className={`w-full text-left p-3 rounded-2xl border transition-all duration-200 active:scale-[0.985] flex items-center gap-3 cursor-pointer ${
                  selected
                    ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                    : 'border-slate-200 bg-white hover:border-slate-300 text-slate-900'
                }`}
              >
                <div className="w-11 h-14 rounded-lg bg-white border border-slate-200 shrink-0 p-1.5 flex flex-col gap-1 overflow-hidden shadow-2xs">
                  {tpl.align === 'band' && (
                    <div className="h-1 w-full rounded-full" style={{ backgroundColor: tpl.defaultAccent }} />
                  )}
                  <div
                    className={`flex flex-col gap-0.5 ${
                      tpl.align === 'center' ? 'items-center' : 'items-start'
                    }`}
                  >
                    <div className="h-1.5 w-6 rounded-xs bg-slate-800" />
                    <div className="h-0.5 w-8 rounded-xs bg-slate-300" />
                  </div>
                  <div className="h-px w-full bg-slate-200 my-0.5" />
                  <div className="flex items-center gap-1">
                    <span
                      className="h-1 w-1 rounded-xs shrink-0"
                      style={{ backgroundColor: tpl.defaultAccent }}
                    />
                    <div className="h-1 w-5 rounded-xs bg-slate-500" />
                  </div>
                  <div className="h-0.5 w-full rounded-xs bg-slate-200" />
                  <div className="h-0.5 w-4/5 rounded-xs bg-slate-200" />
                  <div className="h-0.5 w-full rounded-xs bg-slate-200" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold truncate">{tpl.name}</span>
                    {selected && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-slate-950 shrink-0">
                        Selected
                      </span>
                    )}
                  </div>
                  <p
                    className={`text-[11px] leading-snug mt-0.5 ${
                      selected ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {tpl.tagline}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label className="text-xs font-bold text-slate-700 block mb-2">
          Accent Color
        </label>
        <div className="flex items-center gap-2 flex-wrap">
          {THEME_ACCENT_SWATCHES.map((swatch) => {
            const active = (document.settings.accentColor || '#0f172a').toLowerCase() === swatch.color.toLowerCase();
            return (
              <button
                key={swatch.color}
                type="button"
                onClick={() =>
                  setDocument((prev) => ({
                    ...prev,
                    updatedAt: Date.now(),
                    settings: { ...prev.settings, accentColor: swatch.color },
                  }))
                }
                className={`min-h-[36px] px-3 py-1.5 rounded-full border text-xs font-semibold flex items-center gap-2 cursor-pointer transition active:scale-95 ${
                  active
                    ? 'border-slate-900 bg-slate-100 text-slate-900 shadow-2xs'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                <span
                  className="w-3 h-3 rounded-full shrink-0 border border-black/10"
                  style={{ backgroundColor: swatch.color }}
                />
                <span>{swatch.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-3 pt-1">
        <div>
          <label className="text-xs font-bold text-slate-700 block mb-1.5">
            Font Family
          </label>
          <div className="flex gap-2">
            {(['serif', 'sans', 'mono'] as const).map((font) => (
              <button
                key={font}
                type="button"
                onClick={() =>
                  setDocument((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, fontFamily: font },
                  }))
                }
                className={`flex-1 min-h-[40px] py-2 rounded-xl text-xs font-semibold capitalize border transition-all active:scale-95 cursor-pointer ${
                  document.settings.fontFamily === font
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {font === 'serif' ? 'Serif' : font === 'sans' ? 'Sans' : 'Mono'}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-xs font-bold text-slate-700 block mb-1.5">
            Text Spacing
          </label>
          <div className="flex gap-2">
            {(['compact', 'standard', 'spacious'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() =>
                  setDocument((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, fontSize: sz },
                  }))
                }
                className={`flex-1 min-h-[40px] py-2 rounded-xl text-xs font-semibold capitalize border transition-all active:scale-95 cursor-pointer ${
                  document.settings.fontSize === sz
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  const renderTemplate = () => {
    switch (document.settings.templateId) {
      case 'modern':
        return <ModernTech document={document} />;
      case 'executive':
        return <ExecutiveMinimal document={document} />;
      case 'compact':
        return <CompactCrisp document={document} />;
      case 'editorial':
        return <EditorialClean document={document} />;
      case 'harvard':
      default:
        return <HarvardClassic document={document} />;
    }
  };

  return (
    <div className="flex-1 min-h-0 bg-[#F8FAFC] flex flex-col overflow-hidden font-sans">
      
      {/* Top Action Toolbar */}
      <div className="bg-white border-b border-slate-200/90 px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-2 sm:gap-3 shrink-0 shadow-2xs z-20">
        
        {/* Left: Brand & Desktop Template Selector */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="p-1.5 bg-slate-900 text-white rounded-lg shadow-2xs">
              <FileText size={14} />
            </div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm sm:text-xs tracking-tight text-slate-900 whitespace-nowrap">
                <span className="sm:hidden">Resume</span>
                <span className="hidden sm:inline">Resume Studio</span>
              </span>
              <span className="hidden lg:inline px-2 py-0.5 text-[10px] font-mono font-semibold text-zinc-500 bg-zinc-100 border border-zinc-200/80 rounded-md">
                Standard Editor
              </span>
            </div>
          </div>

          <div className="h-4 w-px bg-zinc-200 hidden md:block" />

          {/* Desktop Unified Themes + Edit with AI Triggers */}
          <div className="hidden md:flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowThemeModal(true)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-xs font-semibold text-slate-800 transition-all active:scale-95 shrink-0 cursor-pointer"
              title="Select Resume Theme"
            >
              <Palette size={13} className="text-slate-600" />
              <span>Themes</span>
              <span className="px-1.5 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-bold text-slate-700">
                {activeTemplateMeta.shortLabel}
              </span>
            </button>
            <button
              type="button"
              onClick={openAiEditModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-semibold transition-all active:scale-95 shrink-0 cursor-pointer shadow-2xs"
              title="Edit your resume using on-device Local AI"
            >
              <Wand2 size={13} className="text-cyan-300" />
              <span>Edit with AI</span>
            </button>
          </div>
        </div>

        {/* Right: Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-nowrap">
          {/* Multi-Version Switcher */}
          <button
            type="button"
            onClick={() => setShowVersionModal(true)}
            className="min-h-[36px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition shadow-2xs shrink-0"
            title="Manage and switch between saved resume versions"
          >
            <Bookmark size={13} className="text-slate-500 shrink-0" />
            <span><span className="hidden sm:inline">Versions </span>({savedVersions.length})</span>
          </button>

          {/* Standardize Formatting (desktop top bar, mobile shown in Preview) */}
          <button
            type="button"
            onClick={handleAutoFix}
            className="hidden md:flex px-3 py-1.5 bg-white border border-zinc-200 hover:bg-zinc-50 text-zinc-700 rounded-xl text-xs font-semibold items-center gap-1.5 transition shadow-2xs shrink-0"
            title="Standardize punctuation, date formats, and bullet typography"
          >
            <CheckCheck size={13} className="text-zinc-700 shrink-0" />
            <span>Standardize</span>
          </button>

          {/* 1-Click Fit to 1-Page (desktop top bar, mobile shown in Preview) */}
          <button
            type="button"
            onClick={handleFitToOnePage}
            className="hidden md:flex px-3 py-1.5 bg-white border border-zinc-200 hover:bg-zinc-50 text-zinc-700 rounded-xl text-xs font-semibold items-center gap-1.5 transition shadow-2xs shrink-0"
            title="Auto-adjust spacing, density & line-height to fit exactly 1 page"
          >
            <Maximize2 size={13} className="text-zinc-700 shrink-0" />
            <span>Fit 1-Page</span>
          </button>

          {/* Export Dropdown Menu */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setShowExportMenu(!showExportMenu)}
              className="min-h-[36px] sm:min-h-0 px-3 sm:px-3.5 py-1.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition shrink-0"
              title="Export Resume in multiple formats"
            >
              <FileDown size={13} className="text-slate-300 shrink-0" />
              <span>Export</span>
              <ChevronDown size={12} className={`text-slate-400 transition-transform ${showExportMenu ? 'rotate-180' : ''}`} />
            </button>

            {showExportMenu && (
              <>
                {/* Mobile Bottom Sheet Modal */}
                <div
                  className="md:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end justify-center p-0"
                  onClick={() => setShowExportMenu(false)}
                >
                  <div
                    className="w-full bg-white rounded-t-2xl p-4 space-y-2 shadow-2xl animate-in slide-in-from-bottom duration-200 pb-mobile-safe"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
                      <span className="font-extrabold text-sm text-zinc-900">Export Resume</span>
                      <button
                        type="button"
                        onClick={() => setShowExportMenu(false)}
                        className="text-zinc-400 hover:text-zinc-700 text-sm font-bold p-1"
                      >
                        ✕
                      </button>
                    </div>

                    <button
                      onClick={() => {
                        exportResumeToDocx(document);
                        setShowExportMenu(false);
                        onSaveToast('📄 Exported ATS Word (.doc) document!');
                      }}
                      className="w-full text-left px-3 py-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 rounded-xl flex items-center gap-2.5 transition"
                    >
                      <FileDown size={15} className="text-blue-600" />
                      <span>Word Document (.doc)</span>
                    </button>

                    <button
                      onClick={() => {
                        exportResumeToLatex(document);
                        setShowExportMenu(false);
                        onSaveToast('📐 Exported LaTeX (.tex) resume!');
                      }}
                      className="w-full text-left px-3 py-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 rounded-xl flex items-center gap-2.5 transition"
                    >
                      <Code size={15} className="text-purple-600" />
                      <span>LaTeX Source (.tex)</span>
                    </button>

                    <button
                      onClick={() => {
                        handleCopyPlainText();
                        setShowExportMenu(false);
                      }}
                      className="w-full text-left px-3 py-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 rounded-xl flex items-center gap-2.5 transition"
                    >
                      <Copy size={15} className="text-zinc-600" />
                      <span>Copy Plain Text</span>
                    </button>

                    <button
                      onClick={() => {
                        exportResumeToPlainText(document);
                        setShowExportMenu(false);
                        onSaveToast('📝 Exported Plain Text (.txt) file!');
                      }}
                      className="w-full text-left px-3 py-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 rounded-xl flex items-center gap-2.5 transition"
                    >
                      <FileText size={15} className="text-zinc-600" />
                      <span>Download .txt File</span>
                    </button>

                    <button
                      onClick={() => {
                        handlePrint();
                        setShowExportMenu(false);
                      }}
                      className="w-full text-left px-3 py-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 rounded-xl flex items-center gap-2.5 transition"
                    >
                      <Printer size={15} className="text-cyan-600" />
                      <span>PDF / Print</span>
                    </button>

                    <div className="border-t border-zinc-100 my-1" />

                    <button
                      onClick={() => {
                        exportResumeJson(document);
                        setShowExportMenu(false);
                      }}
                      className="w-full text-left px-3 py-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 rounded-xl flex items-center gap-2.5 transition"
                    >
                      <Download size={15} className="text-emerald-600" />
                      <span>JSON Backup</span>
                    </button>
                  </div>
                </div>

                {/* Desktop Dropdown */}
                <div className="hidden md:block absolute right-0 top-full mt-1.5 w-48 bg-white border border-zinc-200 rounded-2xl shadow-xl p-1.5 z-50 space-y-1 animate-in fade-in zoom-in-95 duration-100">
                  <button
                    onClick={() => {
                      exportResumeToDocx(document);
                      setShowExportMenu(false);
                      onSaveToast('📄 Exported ATS Word (.doc) document!');
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 rounded-xl flex items-center gap-2 transition"
                  >
                    <FileDown size={14} className="text-blue-600" />
                    <span>Word Document (.doc)</span>
                  </button>

                  <button
                    onClick={() => {
                      exportResumeToLatex(document);
                      setShowExportMenu(false);
                      onSaveToast('📐 Exported LaTeX (.tex) resume!');
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 rounded-xl flex items-center gap-2 transition"
                  >
                    <Code size={14} className="text-purple-600" />
                    <span>LaTeX Source (.tex)</span>
                  </button>

                  <button
                    onClick={() => {
                      handleCopyPlainText();
                      setShowExportMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 rounded-xl flex items-center gap-2 transition"
                  >
                    <Copy size={14} className="text-zinc-600" />
                    <span>Copy Plain Text</span>
                  </button>

                  <button
                    onClick={() => {
                      exportResumeToPlainText(document);
                      setShowExportMenu(false);
                      onSaveToast('📝 Exported Plain Text (.txt) file!');
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 rounded-xl flex items-center gap-2 transition"
                  >
                    <FileText size={14} className="text-zinc-600" />
                    <span>Download .txt File</span>
                  </button>

                  <button
                    onClick={() => {
                      handlePrint();
                      setShowExportMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 rounded-xl flex items-center gap-2 transition"
                  >
                    <Printer size={14} className="text-cyan-600" />
                    <span>PDF / Print</span>
                  </button>

                  <div className="border-t border-zinc-100 my-1" />

                  <button
                    onClick={() => {
                      exportResumeJson(document);
                      setShowExportMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 rounded-xl flex items-center gap-2 transition"
                  >
                    <Download size={14} className="text-emerald-600" />
                    <span>JSON Backup</span>
                  </button>
                </div>
              </>
            )}
          </div>

          <label
            className="p-1.5 bg-white border border-zinc-200 hover:border-zinc-300 text-zinc-600 rounded-xl text-xs transition-all shadow-2xs cursor-pointer shrink-0"
            title="Import JSON backup"
          >
            <Upload size={14} />
            <input type="file" accept=".json" onChange={handleFileImport} className="hidden" />
          </label>
        </div>
      </div>

      {/* Mobile View Toggle Bar: Edit vs Preview */}
      <div className="md:hidden flex items-center justify-center px-3 py-2 bg-slate-100/95 border-b border-slate-200 shrink-0">
        <div className="flex items-center bg-slate-200/80 p-1 rounded-2xl w-full max-w-md gap-1">
          <button
            type="button"
            onClick={() => setMobileResumeSubTab('editor')}
            className={`flex-1 min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              mobileResumeSubTab === 'editor'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Edit3 size={13} />
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileResumeSubTab('preview')}
            className={`flex-1 min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              mobileResumeSubTab === 'preview'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Eye size={13} />
            <span>Preview</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums leading-none ${
                mobileResumeSubTab === 'preview'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-300/80 text-slate-700'
              }`}
            >
              {liveAtsScore.overallScore}%
            </span>
          </button>
        </div>
      </div>

      {/* Main Studio 2-Pane Split */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden relative">
        
        {/* ========================================================= */}
        {/* LEFT PANE: Interactive Structured Resume Editor (45% Width) */}
        {/* ========================================================= */}
        <div className={`w-full md:w-[48%] lg:w-[44%] xl:w-[42%] bg-white border-r border-zinc-200 flex flex-col min-h-0 overflow-hidden ${
          mobileResumeSubTab === 'editor' ? 'flex-1 md:flex-none' : 'hidden md:flex'
        }`}>
          
          {/* Section Navigation Tabs */}
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-200/80 shrink-0">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { id: 'contact', label: 'Contact', icon: User },
                { id: 'skills', label: 'Skills', icon: Code },
                { id: 'experience', label: 'Experience', icon: Briefcase },
                { id: 'summary', label: 'Summary', icon: FileText },
                { id: 'projects', label: 'Projects', icon: Sparkles },
                { id: 'education', label: 'Education', icon: GraduationCap },
                { id: 'settings', label: 'Theme', icon: Sliders },
                { id: 'custom_sections', label: 'Custom', icon: PlusCircle },
              ].map((tab) => {
                const Icon = tab.icon;
                const isActive = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveSection(tab.id as any)}
                    className={`flex items-center gap-1.5 min-h-[38px] sm:min-h-0 px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl transition-all text-[13px] sm:text-xs font-semibold shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-white text-slate-600 border border-slate-200/80 hover:text-slate-900'
                    }`}
                  >
                    <Icon
                      size={13}
                      className={`shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`}
                    />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Editor Form Body (Scrollable) */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 space-y-4 sm:space-y-5">
            
            {/* 1. WORK EXPERIENCE EDITOR */}
            {activeSection === 'experience' && (
              <div className="space-y-4 animate-fadeIn">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-extrabold text-sm text-zinc-900 tracking-tight">
                      Work Experience
                    </h3>
                    <p className="text-[11px] text-zinc-500 font-medium">
                      Add bullet points starting with power verbs and concrete metrics.
                    </p>
                  </div>
                  <button
                    onClick={addExperience}
                    className="min-h-[38px] sm:min-h-0 px-3 py-1.5 bg-slate-900 text-white hover:bg-black rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>Add Role</span>
                  </button>
                </div>

                {document.experience.length === 0 && (
                  <div className="border border-dashed border-slate-300 rounded-2xl p-6 text-center bg-slate-50/60 space-y-2.5">
                    <p className="text-sm font-semibold text-slate-800">No work experience yet</p>
                    <p className="text-xs text-slate-500">
                      Add internships or full-time roles to boost your ATS score.
                    </p>
                    <button
                      type="button"
                      onClick={addExperience}
                      className="min-h-[40px] px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>Add Work Role</span>
                    </button>
                  </div>
                )}

                {document.experience.map((exp) => (
                  <div
                    key={exp.id}
                    className="border border-slate-200 rounded-2xl p-4 bg-slate-50/70 space-y-3.5 shadow-2xs transition-all"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Job Title / Role
                        </label>
                        <input
                          value={exp.role}
                          placeholder="e.g. Full Stack Engineer"
                          onChange={(e) => {
                            const val = e.target.value;
                            setDocument((prev) => ({
                              ...prev,
                              experience: prev.experience.map((item) =>
                                item.id === exp.id ? { ...item, role: val } : item
                              ),
                            }));
                          }}
                          className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs font-semibold text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Company Name
                        </label>
                        <input
                          value={exp.company}
                          placeholder="e.g. Acme Corp"
                          onChange={(e) => {
                            const val = e.target.value;
                            setDocument((prev) => ({
                              ...prev,
                              experience: prev.experience.map((item) =>
                                item.id === exp.id ? { ...item, company: val } : item
                              ),
                            }));
                          }}
                          className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs font-semibold text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Location
                        </label>
                        <input
                          value={exp.location}
                          placeholder="e.g. Bengaluru, India"
                          onChange={(e) => {
                            const val = e.target.value;
                            setDocument((prev) => ({
                              ...prev,
                              experience: prev.experience.map((item) =>
                                item.id === exp.id ? { ...item, location: val } : item
                              ),
                            }));
                          }}
                          className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="flex-1">
                            <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                              Start
                            </label>
                            <input
                              value={exp.startDate}
                              placeholder="Jan 2023"
                              onChange={(e) => {
                                const val = e.target.value;
                                setDocument((prev) => ({
                                  ...prev,
                                  experience: prev.experience.map((item) =>
                                    item.id === exp.id ? { ...item, startDate: val } : item
                                  ),
                                }));
                              }}
                              className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                            />
                          </div>
                          <div className="flex-1">
                            <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                              End
                            </label>
                            <input
                              value={exp.current ? 'Present' : exp.endDate}
                              disabled={exp.current}
                              placeholder="Dec 2025"
                              onChange={(e) => {
                                const val = e.target.value;
                                setDocument((prev) => ({
                                  ...prev,
                                  experience: prev.experience.map((item) =>
                                    item.id === exp.id ? { ...item, endDate: val } : item
                                  ),
                                }));
                              }}
                              className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 disabled:bg-slate-100 disabled:text-slate-500"
                            />
                          </div>
                        </div>
                        <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(exp.current)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setDocument((prev) => ({
                                ...prev,
                                experience: prev.experience.map((item) =>
                                  item.id === exp.id ? { ...item, current: checked } : item
                                ),
                              }));
                            }}
                            className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                          />
                          <span>I currently work here</span>
                        </label>
                      </div>
                    </div>

                    {/* Bullet Points / Achievements */}
                    <div className="space-y-1.5 pt-1">
                      <label className="text-[11px] font-semibold text-slate-600 block">
                        Achievements (one bullet per line)
                      </label>
                      <textarea
                        value={exp.bullets.join('\n')}
                        rows={4}
                        onChange={(e) => {
                          const lines = e.target.value.split('\n');
                          setDocument((prev) => ({
                            ...prev,
                            updatedAt: Date.now(),
                            experience: prev.experience.map((item) =>
                              item.id === exp.id ? { ...item, bullets: lines } : item
                            ),
                          }));
                        }}
                        placeholder="Architected distributed Kafka pipeline, reducing latency by 35%..."
                        className="w-full bg-white border border-slate-200 rounded-xl p-3.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 leading-relaxed"
                      />
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        onClick={() => deleteExperience(exp.id)}
                        className="text-xs text-red-600 hover:text-red-700 font-semibold flex items-center gap-1"
                      >
                        <Trash2 size={12} />
                        <span>Delete Role</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 2. TECHNICAL SKILLS EDITOR */}
            {activeSection === 'skills' && (
              <div className="space-y-4 animate-fadeIn">
                <div>
                  <h3 className="font-extrabold text-sm text-zinc-900 tracking-tight">
                    Technical Skills &amp; Stack Matrix
                  </h3>
                  <p className="text-[11px] text-zinc-500 font-medium">
                    Categorize technologies to maximize ATS boolean search density.
                  </p>
                </div>

                {(
                  [
                    { key: 'languages', label: 'Programming Languages', placeholder: 'TypeScript, JavaScript, Python, Go, Java, SQL, C++...' },
                    { key: 'frontend', label: 'Frontend Technologies', placeholder: 'React, Next.js, TailwindCSS, Redux, Vite, Vue, HTML5, CSS3...' },
                    { key: 'backend', label: 'Backend & APIs', placeholder: 'Node.js, Express, FastAPI, REST APIs, GraphQL, Microservices...' },
                    { key: 'databases', label: 'Databases & Storage', placeholder: 'PostgreSQL, Redis, MongoDB, MySQL, DynamoDB, ElasticSearch...' },
                    { key: 'cloudDevops', label: 'Cloud & DevOps', placeholder: 'AWS, Docker, Kubernetes, CI/CD, GitHub Actions, Linux, Terraform...' },
                    { key: 'tools', label: 'Tools, Testing & Architecture', placeholder: 'Git, Jest, Playwright, Postman, Docker Compose, System Design...' },
                  ] as Array<{ key: keyof typeof document.skills; label: string; placeholder: string }>
                ).map((cat) => (
                  <div key={cat.key} className="border border-zinc-200 rounded-2xl p-3.5 bg-zinc-50/60 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-zinc-900 block">{cat.label}</span>
                      <span className="text-[10px] text-zinc-400 font-mono">
                        {(document.skills[cat.key] || []).length} skills
                      </span>
                    </div>

                    {/* Direct Comma-Separated Input */}
                    <textarea
                      value={(document.skills[cat.key] || []).join(', ')}
                      rows={2}
                      onChange={(e) => {
                        const items = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
                        setDocument((prev) => ({
                          ...prev,
                          updatedAt: Date.now(),
                          skills: {
                            ...prev.skills,
                            [cat.key]: items,
                          },
                        }));
                      }}
                      placeholder={cat.placeholder}
                      className="w-full bg-white border border-slate-200 rounded-xl p-3 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 leading-relaxed resize-none"
                    />

                    {/* Visual Pill Chips */}
                    {(document.skills[cat.key] || []).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {(document.skills[cat.key] || []).map((skill) => (
                          <span
                            key={skill}
                            className="bg-white border border-zinc-200 text-zinc-800 text-xs px-2.5 py-0.5 rounded-lg font-medium flex items-center gap-1.5 shadow-2xs"
                          >
                            <span>{skill}</span>
                            <button
                              type="button"
                              onClick={() => removeSkillFromCategory(cat.key, skill)}
                              className="text-zinc-400 hover:text-red-600 font-bold"
                              title={`Remove ${skill}`}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* 3. EXECUTIVE SUMMARY EDITOR */}
            {activeSection === 'summary' && (
              <div className="space-y-3 animate-fadeIn">
                <div>
                  <h3 className="font-extrabold text-sm text-zinc-900 tracking-tight">
                    Executive Summary
                  </h3>
                  <p className="text-[11px] text-zinc-500 font-medium">
                    A crisp 2-3 line candidate pitch describing years of experience & core value.
                  </p>
                </div>

                <div className="relative">
                  <textarea
                    value={document.summary}
                    rows={5}
                    onChange={(e) =>
                      setDocument((prev) => ({ ...prev, summary: e.target.value, updatedAt: Date.now() }))
                    }
                    placeholder="Senior Full Stack Engineer with 5+ years of experience building scalable web platforms..."
                    className="w-full bg-white border border-slate-200 rounded-2xl p-3.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 leading-relaxed"
                  />
                  <span className="absolute bottom-3 right-3.5 text-[11px] font-mono text-slate-400">
                    {document.summary.split(/\s+/).filter(Boolean).length} words
                  </span>
                </div>
              </div>
            )}

            {/* 4. CONTACT & ONLINE PROFILES */}
            {activeSection === 'contact' && (
              <div className="space-y-4 animate-fadeIn">
                <div>
                  <h3 className="font-bold text-base sm:text-sm text-slate-900 tracking-tight">
                    Contact Details
                  </h3>
                  <p className="text-xs sm:text-[11px] text-slate-500">
                    Shown at the top of your resume.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      Full Name
                    </label>
                    <input
                      value={document.contact.fullName}
                      placeholder="e.g. Kammari Sai Prasad Chary"
                      onChange={(e) => updateContact('fullName', e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs font-semibold text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      inputMode="email"
                      value={document.contact.email}
                      placeholder="you@example.com"
                      onChange={(e) => updateContact('email', e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      inputMode="tel"
                      value={document.contact.phone}
                      placeholder="+91 98765 43210"
                      onChange={(e) => updateContact('phone', e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      City / Location
                    </label>
                    <input
                      value={document.contact.location}
                      placeholder="Hyderabad, India"
                      onChange={(e) => updateContact('location', e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      LinkedIn
                    </label>
                    <input
                      inputMode="url"
                      value={document.contact.linkedIn}
                      placeholder="linkedin.com/in/yourname"
                      onChange={(e) => updateContact('linkedIn', e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      GitHub
                    </label>
                    <input
                      inputMode="url"
                      value={document.contact.gitHub}
                      placeholder="github.com/yourname"
                      onChange={(e) => updateContact('gitHub', e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      Portfolio / Website
                    </label>
                    <input
                      inputMode="url"
                      value={document.contact.portfolio}
                      placeholder="yourwebsite.dev"
                      onChange={(e) => updateContact('portfolio', e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 5. FEATURED PROJECTS EDITOR */}
            {activeSection === 'projects' && (
              <div className="space-y-4 animate-fadeIn">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-extrabold text-sm text-zinc-900 tracking-tight">
                      Featured Projects
                    </h3>
                    <p className="text-[11px] text-zinc-500 font-medium">
                      Showcase hands-on software architectures and live systems.
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      const newProj = {
                        id: `proj_${Date.now()}`,
                        name: '',
                        techStack: [],
                        bullets: [],
                      };
                      setDocument((prev) => ({
                        ...prev,
                        projects: [newProj, ...prev.projects],
                      }));
                    }}
                    className="px-2.5 py-1 bg-cyan-50 text-cyan-700 border border-cyan-300 rounded-lg text-xs font-bold flex items-center gap-1"
                  >
                    <Plus size={13} />
                    <span>Add Project</span>
                  </button>
                </div>

                {document.projects.length === 0 && (
                  <div className="border border-dashed border-slate-300 rounded-2xl p-6 text-center bg-slate-50/60 space-y-2.5">
                    <p className="text-sm font-semibold text-slate-800">No projects added yet</p>
                    <p className="text-xs text-slate-500">
                      Include key personal or production projects with impact.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setDocument((prev) => ({
                          ...prev,
                          projects: [{ id: `proj_${Date.now()}`, name: '', techStack: [], bullets: [] }, ...prev.projects],
                        }))
                      }
                      className="min-h-[40px] px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>Add Project</span>
                    </button>
                  </div>
                )}

                {document.projects.map((proj) => (
                  <div key={proj.id} className="border border-zinc-200 rounded-2xl p-3.5 bg-zinc-50/50 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        value={proj.name}
                        placeholder="Project Name"
                        onChange={(e) => {
                          const val = e.target.value;
                          setDocument((prev) => ({
                            ...prev,
                            projects: prev.projects.map((p) =>
                              p.id === proj.id ? { ...p, name: val } : p
                            ),
                          }));
                        }}
                        className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs font-semibold text-slate-900 outline-none focus:border-slate-900"
                      />
                      <input
                        value={proj.url || ''}
                        placeholder="Live URL / Demo Link"
                        onChange={(e) => {
                          const val = e.target.value;
                          setDocument((prev) => ({
                            ...prev,
                            projects: prev.projects.map((p) =>
                              p.id === proj.id ? { ...p, url: val } : p
                            ),
                          }));
                        }}
                        className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900"
                      />
                    </div>

                    <div className="space-y-1">
                      <textarea
                        value={proj.bullets.join('\n')}
                        rows={3}
                        placeholder="Project description and key outcomes (one per line)..."
                        onChange={(e) => {
                          const lines = e.target.value.split('\n');
                          setDocument((prev) => ({
                            ...prev,
                            projects: prev.projects.map((p) =>
                              p.id === proj.id ? { ...p, bullets: lines } : p
                            ),
                          }));
                        }}
                        className="w-full bg-white border border-slate-200 rounded-xl p-3 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900 leading-relaxed"
                      />
                    </div>

                    <div className="flex justify-end">
                      <button
                        onClick={() =>
                          setDocument((prev) => ({
                            ...prev,
                            projects: prev.projects.filter((p) => p.id !== proj.id),
                          }))
                        }
                        className="text-xs text-red-600 hover:underline font-semibold"
                      >
                        Delete Project
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 6. EDUCATION & CERTS EDITOR */}
            {activeSection === 'education' && (
              <div className="space-y-4 animate-fadeIn">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-extrabold text-sm text-zinc-900 tracking-tight">
                      Education &amp; Academic Credentials
                    </h3>
                    <p className="text-[11px] text-zinc-500 font-medium">Degrees, honors, and accredited certifications.</p>
                  </div>
                  <button
                    onClick={() => {
                      const newEdu = {
                        id: `edu_${Date.now()}`,
                        institution: '',
                        degree: '',
                        location: '',
                        graduationYear: '',
                      };
                      setDocument((prev) => ({
                        ...prev,
                        education: [newEdu, ...prev.education],
                      }));
                    }}
                    className="px-2.5 py-1 bg-cyan-50 text-cyan-700 border border-cyan-300 rounded-lg text-xs font-bold flex items-center gap-1"
                  >
                    <Plus size={13} />
                    <span>Add Degree</span>
                  </button>
                </div>

                {document.education.length === 0 && (
                  <div className="border border-dashed border-slate-300 rounded-2xl p-6 text-center bg-slate-50/60 space-y-2.5">
                    <p className="text-sm font-semibold text-slate-800">No education added yet</p>
                    <p className="text-xs text-slate-500">
                      Add your degree, college, or key certifications.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setDocument((prev) => ({
                          ...prev,
                          education: [
                            { id: `edu_${Date.now()}`, institution: '', degree: '', location: '', graduationYear: '' },
                            ...prev.education,
                          ],
                        }))
                      }
                      className="min-h-[40px] px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>Add Education</span>
                    </button>
                  </div>
                )}

                {document.education.map((edu) => (
                  <div key={edu.id} className="border border-zinc-200 rounded-2xl p-3.5 bg-zinc-50/50 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        value={edu.institution}
                        placeholder="University / Institution"
                        onChange={(e) => {
                          const val = e.target.value;
                          setDocument((prev) => ({
                            ...prev,
                            education: prev.education.map((ed) =>
                              ed.id === edu.id ? { ...ed, institution: val } : ed
                            ),
                          }));
                        }}
                        className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs font-semibold text-slate-900 outline-none focus:border-slate-900"
                      />
                      <input
                        value={edu.degree}
                        placeholder="Degree (e.g. B.Tech in Computer Science)"
                        onChange={(e) => {
                          const val = e.target.value;
                          setDocument((prev) => ({
                            ...prev,
                            education: prev.education.map((ed) =>
                              ed.id === edu.id ? { ...ed, degree: val } : ed
                            ),
                          }));
                        }}
                        className="w-full min-h-[44px] sm:min-h-0 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 sm:px-2.5 sm:py-1.5 text-[14px] sm:text-xs text-slate-800 outline-none focus:border-slate-900"
                      />
                    </div>
                    <div className="flex justify-end pt-1">
                      <button
                        onClick={() =>
                          setDocument((prev) => ({
                            ...prev,
                            education: prev.education.filter((ed) => ed.id !== edu.id),
                          }))
                        }
                        className="text-xs text-red-600 hover:underline font-semibold"
                      >
                        Delete Degree
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 7. THEME, RESUME TYPES & TYPOGRAPHY SETTINGS */}
            {activeSection === 'settings' && (
              <div className="space-y-4 animate-fadeIn">
                <div>
                  <h3 className="font-bold text-base sm:text-sm text-slate-900 tracking-tight">
                    Resume Theme &amp; Type
                  </h3>
                  <p className="text-xs sm:text-[11px] text-slate-500">
                    Tap any resume type below to switch layout immediately.
                  </p>
                </div>
                {renderThemePickerBody(false)}
              </div>
            )}

            {/* 8. CREATE OWN - ADVANCED CUSTOM SECTION BUILDER */}
            {activeSection === 'custom_sections' && (
              <CustomSectionBuilder
                document={document}
                onUpdateDocument={setDocument}
                onToast={onSaveToast}
              />
            )}

          </div>

          {/* Bottom Bar: Sync Profile & Mobile Preview Jump */}
          <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0 text-xs">
            <span className="text-[11px] text-slate-500 font-medium truncate hidden sm:inline">
              Saved automatically
            </span>
            <div className="flex items-center justify-between sm:justify-end w-full sm:w-auto gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleLoadDemoResume}
                  className="hidden md:inline-flex px-2.5 py-1 text-amber-700 hover:text-amber-900 bg-amber-50/80 hover:bg-amber-100/80 border border-amber-200/80 rounded-lg font-bold items-center gap-1 transition-colors text-xs"
                  title="Load full ATS-optimized engineering demo resume"
                >
                  <Sparkles size={11} className="text-amber-600" />
                  <span>Load Demo</span>
                </button>
                <button
                  type="button"
                  onClick={handleImportFromPersona}
                  className="min-h-[38px] sm:min-h-0 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl font-semibold flex items-center gap-1.5 transition-colors text-xs cursor-pointer"
                >
                  <RefreshCw size={12} />
                  <span>Sync Profile</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setMobileResumeSubTab('preview')}
                className="md:hidden min-h-[38px] px-4 py-1.5 bg-slate-900 text-white rounded-xl font-semibold flex items-center gap-1.5 text-xs cursor-pointer"
              >
                <span>Preview</span>
                <ArrowRight size={13} />
              </button>
            </div>
          </div>

        </div>

        {/* ========================================================= */}
        {/* RIGHT PANE: Live Document Canvas & Real-time ATS Cockpit  */}
        {/* ========================================================= */}
        <div className={`flex-1 min-h-0 bg-[#E2E8F0] flex flex-col overflow-hidden relative ${
          mobileResumeSubTab === 'preview' ? 'flex' : 'hidden md:flex'
        }`}>
          
          {/* Top Live ATS Metrics HUD */}
          <div className="bg-white/95 backdrop-blur-md border-b border-zinc-300/80 px-3 sm:px-4 py-2 flex items-center justify-between gap-2 sm:gap-3 shadow-xs shrink-0 z-20 overflow-x-auto no-scrollbar flex-nowrap">
            
            {/* Left: Document View Label */}
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-xs font-extrabold text-zinc-800 tracking-tight whitespace-nowrap">
                <span className="hidden sm:inline">Live Document </span>Preview
              </span>
            </div>

            {/* Right: Direct Edit, Undo/Redo & Zoom Controls */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-nowrap">
              <button
                onClick={() => setIsDocumentEditMode(!isDocumentEditMode)}
                className={`min-h-[32px] px-2.5 sm:px-3 py-1 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer ${
                  isDocumentEditMode
                    ? 'bg-gradient-to-r from-cyan-600 to-blue-600 border-cyan-500 text-white shadow-xs'
                    : 'bg-zinc-100 text-zinc-700 border-zinc-300 hover:bg-zinc-200'
                }`}
                title="Toggle Direct Document Editor (Tap any text on page to edit)"
              >
                <Edit3 size={13} className={isDocumentEditMode ? 'text-white' : 'text-cyan-600'} />
                <span className="hidden sm:inline">{isDocumentEditMode ? 'Direct Edit: ON' : 'Edit Document'}</span>
                <span className="sm:hidden">{isDocumentEditMode ? 'Editing' : 'Edit'}</span>
              </button>

              {/* Undo / Redo Controls */}
              <div className="flex items-center gap-0.5 bg-zinc-100 p-0.5 rounded-lg border border-zinc-300 shrink-0">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={historyIdx <= 0}
                  className="p-1.5 text-zinc-600 hover:text-zinc-900 disabled:opacity-30 disabled:hover:text-zinc-600 transition-colors"
                  title="Undo (Ctrl+Z)"
                >
                  <Undo2 size={13} />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={historyIdx >= history.length - 1}
                  className="p-1.5 text-zinc-600 hover:text-zinc-900 disabled:opacity-30 disabled:hover:text-zinc-600 transition-colors"
                  title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
                >
                  <Redo2 size={13} />
                </button>
              </div>

              <div className="h-4 w-px bg-zinc-300 mx-0.5 sm:mx-1 shrink-0" />

              <div className="flex items-center gap-0.5 bg-zinc-100 p-0.5 rounded-lg border border-zinc-300 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    userChangedZoomRef.current = true;
                    setZoom((z) => Math.max(30, z - 15));
                  }}
                  className="min-w-[30px] min-h-[28px] flex items-center justify-center rounded-md text-zinc-700 hover:bg-white hover:text-zinc-950 active:scale-95 transition cursor-pointer"
                  title="Zoom Out"
                  aria-label="Zoom Out"
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  type="button"
                  onClick={resetFitZoom}
                  className="text-[11px] font-mono font-bold px-1.5 py-1 rounded-md text-zinc-800 hover:bg-white min-w-[40px] text-center cursor-pointer"
                  title="Reset zoom to fit screen"
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  onClick={() => {
                    userChangedZoomRef.current = true;
                    setZoom((z) => Math.min(200, z + 15));
                  }}
                  className="min-w-[30px] min-h-[28px] flex items-center justify-center rounded-md text-zinc-700 hover:bg-white hover:text-zinc-950 active:scale-95 transition cursor-pointer"
                  title="Zoom In"
                  aria-label="Zoom In"
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            </div>
          </div>

          {/* Mobile Themes & Edit with AI Popup Triggers */}
          <div className="md:hidden bg-slate-50/95 border-b border-slate-200 px-3 py-2 flex items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowThemeModal(true)}
                className="min-h-[34px] px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <Palette size={13} className="text-slate-200" />
                <span>Themes</span>
                <span className="px-1.5 py-0.5 rounded-md bg-white/15 text-[10px] font-medium text-white">
                  {activeTemplateMeta.shortLabel}
                </span>
              </button>
              <button
                type="button"
                onClick={openAiEditModal}
                className="min-h-[34px] px-2.5 py-1.5 rounded-xl bg-cyan-50 border border-cyan-300/80 text-cyan-950 text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <Wand2 size={13} className="text-cyan-700" />
                <span>Edit with AI</span>
              </button>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleAutoFix}
                className="min-h-[34px] px-3 py-1 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 active:scale-95 transition"
              >
                Format
              </button>
              <button
                type="button"
                onClick={handleFitToOnePage}
                className="min-h-[34px] px-3 py-1 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 active:scale-95 transition"
              >
                1-Page
              </button>
            </div>
          </div>

          {/* Document Canvas Container with Exact Proportional Scaling & Pinch-to-Zoom */}
          <div
            ref={previewFrameRef}
            onTouchStart={(e) => {
              if (e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                pinchStateRef.current = { startDist: Math.hypot(dx, dy), startZoom: zoom };
              }
            }}
            onTouchMove={(e) => {
              if (e.touches.length === 2 && pinchStateRef.current) {
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const dist = Math.hypot(dx, dy);
                if (pinchStateRef.current.startDist > 10) {
                  userChangedZoomRef.current = true;
                  const ratio = dist / pinchStateRef.current.startDist;
                  const next = Math.max(30, Math.min(200, Math.round(pinchStateRef.current.startZoom * ratio)));
                  setZoom(next);
                }
              }
            }}
            onTouchEnd={(e) => {
              if (e.touches.length < 2) {
                pinchStateRef.current = null;
              }
            }}
            className="flex-1 min-h-0 w-full overflow-auto p-2.5 sm:p-8 touch-pan-x touch-pan-y touch-pinch-zoom"
          >
            <div
              style={{
                width: `${Math.round(816 * (zoom / 100))}px`,
                height: `${Math.max(360, Math.round(paperNaturalHeight * (zoom / 100)))}px`,
              }}
              className="relative shrink-0 mx-auto"
            >
              <div
                ref={paperBoxRef}
                style={{
                  width: '816px',
                  transform: `scale(${zoom / 100})`,
                  transformOrigin: 'top left',
                }}
                className="w-[816px]"
              >
                {isDocumentEditMode ? (
                  <DocumentCanvas
                    document={document}
                    onUpdateDocument={setDocument}
                    isEditMode={true}
                    onToggleEditMode={() => setIsDocumentEditMode(!isDocumentEditMode)}
                    zoom={100}
                    onToast={onSaveToast}
                  />
                ) : (
                  renderTemplate()
                )}
              </div>
            </div>
          </div>

        </div>

      </div>

      {/* Multi-Version Resume Management Modal */}
      {showVersionModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 animate-scaleUp max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
              <div className="flex items-center gap-2">
                <Bookmark className="text-cyan-600" size={18} />
                <h3 className="font-extrabold text-sm text-zinc-900">Saved Resume Versions</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowVersionModal(false)}
                className="text-zinc-400 hover:text-zinc-700 text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {/* Save Current Resume Form */}
            <form onSubmit={handleSaveCurrentVersion} className="space-y-2">
              <label className="text-[11px] font-bold text-zinc-600 block">
                Save Current Resume as New Version:
              </label>
              <div className="flex items-center gap-2">
                <input
                  value={newVersionName}
                  onChange={(e) => setNewVersionName(e.target.value)}
                  placeholder="e.g. Senior Backend Engineer (Go/AWS)..."
                  className="flex-1 bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-xs text-zinc-900 outline-none focus:border-cyan-500 font-medium"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 bg-black hover:bg-zinc-800 text-white rounded-xl text-xs font-bold transition-all shrink-0"
                >
                  Save
                </button>
              </div>
            </form>

            {/* List of Saved Versions */}
            <div className="space-y-2 pt-2 border-t border-zinc-100 max-h-60 overflow-y-auto">
              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 block">
                Your Saved Profiles ({savedVersions.length}):
              </span>

              {savedVersions.length === 0 ? (
                <p className="text-xs text-zinc-400 italic py-2 text-center">
                  No saved versions yet. Save your current draft above!
                </p>
              ) : (
                savedVersions.map((ver) => (
                  <div
                    key={ver.id}
                    onClick={() => handleLoadVersion(ver)}
                    className="p-3 bg-zinc-50 hover:bg-cyan-50/60 border border-zinc-200 hover:border-cyan-300 rounded-xl cursor-pointer flex items-center justify-between group transition-all"
                  >
                    <div>
                      <h4 className="font-bold text-xs text-zinc-900 group-hover:text-cyan-900">
                        {ver.name}
                      </h4>
                      <span className="text-[10px] text-zinc-400 font-mono">
                        Saved {new Date(ver.updatedAt).toLocaleDateString()}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold text-cyan-600 opacity-0 group-hover:opacity-100 transition-opacity">
                        Load ➔
                      </span>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteVersion(ver.id, e)}
                        className="text-zinc-400 hover:text-red-600 p-1 transition-colors"
                        title="Delete version"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Smooth Animated Themes Selection Popup (Portaled above bottom nav pill) */}
      {showThemeModal && typeof document !== 'undefined' && typeof globalThis.document !== 'undefined' && createPortal(
        <div
          className="za-sheet-backdrop fixed inset-0 z-[10001] bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setShowThemeModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Choose Resume Theme"
        >
          <div
            className="za-sheet-panel bg-slate-50 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200/80 max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="md:hidden w-10 h-1 rounded-full bg-slate-300 mx-auto mt-2.5 mb-0.5 shrink-0" />
            <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-xl bg-slate-900 text-white flex items-center justify-center">
                  <Palette size={15} />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Resume Themes</h3>
                  <p className="text-[11px] text-slate-500">Pick a layout and style</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowThemeModal(false)}
                className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition cursor-pointer"
                aria-label="Close themes"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
              {renderThemePickerBody(true)}
            </div>

            <div className="px-5 py-3 bg-white border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowThemeModal(false)}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold active:scale-95 transition cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>,
        globalThis.document.body
      )}

      {/* Local AI Resume Editor Popup (Portaled above bottom nav pill) */}
      {showAiEditModal && typeof document !== 'undefined' && typeof globalThis.document !== 'undefined' && createPortal(
        <div
          className="za-sheet-backdrop fixed inset-0 z-[10001] bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => !aiEditing && setShowAiEditModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Edit Resume with Local AI"
        >
          <div
            className="za-sheet-panel bg-slate-50 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200/80 max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="md:hidden w-10 h-1 rounded-full bg-slate-300 mx-auto mt-2.5 mb-0.5 shrink-0" />
            <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-xl bg-slate-900 text-cyan-300 flex items-center justify-center">
                  <Wand2 size={15} />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Edit with Local AI</h3>
                  <p className="text-[11px] text-slate-500">Private on-device editing • Undo supported</p>
                </div>
              </div>
              <button
                type="button"
                disabled={aiEditing}
                onClick={() => setShowAiEditModal(false)}
                className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition cursor-pointer disabled:opacity-40"
                aria-label="Close AI editor"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Make summary stronger and concise',
                  'Rewrite bullets with clear impact metrics',
                  'Shorten text to fit 1 page cleanly',
                  'Tailor for Senior Full Stack role',
                ].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={aiEditing}
                    onClick={() => setAiEditPrompt(chip)}
                    className="px-3 py-1.5 rounded-full bg-white border border-slate-200 hover:border-slate-400 text-[11px] font-semibold text-slate-700 cursor-pointer transition disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                  What should Local AI change in your resume?
                </label>
                <textarea
                  value={aiEditPrompt}
                  onChange={(e) => setAiEditPrompt(e.target.value)}
                  rows={4}
                  disabled={aiEditing}
                  placeholder="e.g. Make my executive summary punchier and tighten my experience bullets around React, Node.js, and performance..."
                  className="w-full rounded-2xl border border-slate-200 bg-white p-3.5 text-[14px] sm:text-xs text-slate-900 outline-none focus:border-slate-900 leading-relaxed"
                />
              </div>

              {aiEditError && (
                <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {aiEditError}
                </p>
              )}
            </div>

            <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (aiEditing) {
                    void abortEmbeddedLlm();
                  }
                  setShowAiEditModal(false);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                {aiEditing ? 'Stop' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={aiEditing || !aiEditPrompt.trim()}
                onClick={() => void handleApplyAiResumeEdit()}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition cursor-pointer disabled:opacity-50"
              >
                <Sparkles size={13} className={aiEditing ? 'animate-spin' : 'text-cyan-300'} />
                <span>{aiEditing ? 'Editing with AI...' : 'Apply Changes'}</span>
              </button>
            </div>
          </div>
        </div>,
        globalThis.document.body
      )}
    </div>
  );
};
