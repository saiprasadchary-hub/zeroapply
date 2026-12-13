export interface UnansweredQuestionItem {
  id: string;
  question: string;
  normalizedQuestion: string;
  jobTitle: string;
  companyName: string;
  platform: string;
  inputType?: string;
  options?: string[];
  reason?: string;
  timestamp: number;
  resolved: boolean;
  savedAnswer?: string;
}

const STORAGE_KEY = 'zeroapply_unanswered_questions_v1';
const MAX_ITEMS = 100;

function normalizeKey(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[*?:!.,;'"()[\]{}_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadItems(): UnansweredQuestionItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistItems(items: UnansweredQuestionItem[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
  } catch {}
}

type Listener = (items: UnansweredQuestionItem[]) => void;

class UnansweredQuestionsStore {
  private items: UnansweredQuestionItem[] = loadItems();
  private listeners = new Set<Listener>();

  private notify(): void {
    persistItems(this.items);
    const snapshot = [...this.items];
    for (const cb of this.listeners) {
      try {
        cb(snapshot);
      } catch {}
    }
  }

  public getAll(): UnansweredQuestionItem[] {
    return [...this.items];
  }

  public getPending(): UnansweredQuestionItem[] {
    return this.items.filter((i) => !i.resolved);
  }

  public getPendingCount(): number {
    let count = 0;
    for (const item of this.items) {
      if (!item.resolved) count++;
    }
    return count;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener([...this.items]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public recordUnanswered(input: {
    question: string;
    jobTitle?: string;
    companyName?: string;
    platform?: string;
    inputType?: string;
    options?: string[];
    reason?: string;
  }): UnansweredQuestionItem | null {
    const cleanQuestion = (input.question || '').trim();
    const norm = normalizeKey(cleanQuestion);
    if (!norm || norm.length < 2) return null;

    const existingIdx = this.items.findIndex((i) => !i.resolved && i.normalizedQuestion === norm);
    const item: UnansweredQuestionItem = {
      id: existingIdx >= 0 ? this.items[existingIdx].id : `uq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      question: cleanQuestion,
      normalizedQuestion: norm,
      jobTitle: input.jobTitle || 'Job Application',
      companyName: input.companyName || 'Company',
      platform: input.platform || 'Portal',
      inputType: input.inputType,
      options: input.options?.slice(0, 12),
      reason: input.reason,
      timestamp: Date.now(),
      resolved: false,
    };

    if (existingIdx >= 0) {
      this.items.splice(existingIdx, 1);
    }
    this.items = [item, ...this.items].slice(0, MAX_ITEMS);
    this.notify();

    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('zeroapply_unanswered_recorded', { detail: item }));
      } catch {}
    }
    return item;
  }

  public markResolved(idOrQuestion: string, answer: string): void {
    const trimmed = (answer || '').trim();
    const norm = normalizeKey(idOrQuestion);
    let changed = false;
    this.items = this.items.map((item) => {
      if (item.id === idOrQuestion || item.normalizedQuestion === norm) {
        changed = true;
        return { ...item, resolved: true, savedAnswer: trimmed };
      }
      return item;
    });
    if (changed) this.notify();
  }

  public markResolvedByQuestion(question: string, answer: string): void {
    this.markResolved(question, answer);
  }

  public dismiss(id: string): void {
    const next = this.items.filter((i) => i.id !== id);
    if (next.length !== this.items.length) {
      this.items = next;
      this.notify();
    }
  }

  public clearAll(): void {
    this.items = [];
    this.notify();
  }
}

export const unansweredQuestionsStore = new UnansweredQuestionsStore();
