/**
 * ZeroApply Memory - Resume Context Retriever
 * Performs semantic chunking and keyword relevance retrieval (Lightweight RAG)
 * from the candidate's resume and persona text.
 */

import type { PersonaData } from '../../types';
import { tokenize } from './questionMemoryBank';

export interface ResumeChunk {
  id: string;
  section: 'summary' | 'experience' | 'education' | 'skills' | 'projects' | 'general' | 'auth' | 'references' | 'coursework';
  content: string;
  keywords: Set<string>;
}

/**
 * Extracts normalized unique keywords from text.
 */
export function extractKeywords(text: string): string[] {
  return Array.from(new Set(tokenize(text)));
}

/**
 * Chunks resume into semantic sections from both structured resumeChunks and raw resumeText.
 */
export function buildResumeChunks(persona: PersonaData): ResumeChunk[] {
  const chunks: ResumeChunk[] = [];

  // 1. Ingest structured resumeChunks (from memory chunks tab / parser)
  if (persona.resumeChunks && typeof persona.resumeChunks === 'object') {
    for (const [key, value] of Object.entries(persona.resumeChunks)) {
      if (typeof value === 'string' && value.trim()) {
        let section: ResumeChunk['section'] = 'general';
        const keyLower = key.toLowerCase();
        if (keyLower.includes('summary') || keyLower.includes('bio')) section = 'summary';
        else if (keyLower.includes('experience') || keyLower.includes('employment') || keyLower.includes('history')) section = 'experience';
        else if (keyLower.includes('education') || keyLower.includes('academic') || keyLower.includes('degree')) section = 'education';
        else if (keyLower.includes('course') || keyLower.includes('subject')) section = 'coursework';
        else if (keyLower.includes('reference') || keyLower.includes('referee') || keyLower.includes('supervisor')) section = 'references';
        else if (keyLower.includes('skill') || keyLower.includes('tech')) section = 'skills';
        else if (keyLower.includes('project')) section = 'projects';
        else if (keyLower.includes('auth') || keyLower.includes('visa') || keyLower.includes('sponsor')) section = 'auth';

        chunks.push({
          id: `chunk_${key}`,
          section,
          content: `${key.toUpperCase()}:\n${value.trim()}`,
          keywords: new Set(extractKeywords(value)),
        });
      }
    }
  }

  // 2. Parse raw resumeText if provided
  const text = persona.resumeText || '';
  if (text.trim()) {
    const sectionRegex = /(PROFESSIONAL SUMMARY|WORK EXPERIENCE|EXPERIENCE|EMPLOYMENT HISTORY|EDUCATION|ACADEMICS|TECHNICAL SKILLS|SKILLS|PROJECTS|KEY PROJECTS|CERTIFICATIONS)/gi;
    const parts = text.split(sectionRegex);

    if (parts.length > 1) {
      let currentSection: ResumeChunk['section'] = 'general';
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i].trim();
        if (!part) continue;

        if (i % 2 === 1) {
          const upper = part.toUpperCase();
          if (upper.includes('SUMMARY')) currentSection = 'summary';
          else if (upper.includes('EXPERIENCE') || upper.includes('EMPLOYMENT')) currentSection = 'experience';
          else if (upper.includes('EDUCATION') || upper.includes('ACADEMIC')) currentSection = 'education';
          else if (upper.includes('SKILL')) currentSection = 'skills';
          else if (upper.includes('PROJECT')) currentSection = 'projects';
          else currentSection = 'general';
        } else {
          // Avoid duplicate chunks if already covered by resumeChunks
          const isDuplicate = chunks.some(c => c.section === currentSection && c.content.includes(part.slice(0, 50)));
          if (!isDuplicate) {
            chunks.push({
              id: `chunk_raw_${chunks.length + 1}`,
              section: currentSection,
              content: part,
              keywords: new Set(extractKeywords(part)),
            });
          }
        }
      }
    } else if (chunks.length === 0) {
      chunks.push({
        id: 'chunk_all',
        section: 'general',
        content: text.trim(),
        keywords: new Set(extractKeywords(text)),
      });
    }
  }

  // 3. Fallback to basic persona fields if chunks are still empty
  if (chunks.length === 0) {
    const fallbackParts = [
      `Name: ${persona.fullName}`,
      `Roles: ${(persona.targetRoles || []).join(', ')}`,
      `Skills: ${(persona.techStack || []).join(', ')}`,
      `Experience: ${persona.experienceYears || 0} years`,
      `Location: ${persona.location || ''}`,
      persona.education ? `Education: ${persona.education}` : '',
      persona.experienceSummary ? `Summary: ${persona.experienceSummary}` : '',
    ].filter(Boolean);

    const fallback = fallbackParts.join('\n');
    chunks.push({
      id: 'persona_overview',
      section: 'general',
      content: fallback,
      keywords: new Set(extractKeywords(fallback)),
    });
  }

  // 4. Always ensure tech stack skills are included if provided in persona
  if (persona.techStack && persona.techStack.length > 0 && !chunks.some(c => c.id === 'chunk_skills')) {
    const techContent = `Technical Skills: ${persona.techStack.join(', ')}`;
    chunks.push({
      id: 'chunk_tech_stack',
      section: 'skills',
      content: techContent,
      keywords: new Set(extractKeywords(techContent)),
    });
  }

  return chunks;
}

const SYNONYM_MAP: ReadonlyMap<string, readonly string[]> = new Map([
  ['internship', ['experience', 'project', 'projects', 'coursework', 'training', 'built', 'intern']],
  ['intern', ['internship', 'student', 'fresher', 'project', 'projects', 'coursework']],
  ['experience', ['worked', 'built', 'developed', 'engineered', 'intern', 'project', 'projects']],
  ['backend', ['node', 'nodejs', 'express', 'fastapi', 'django', 'spring', 'api', 'apis', 'server', 'database', 'sql', 'postgresql', 'mongodb']],
  ['frontend', ['react', 'nextjs', 'typescript', 'javascript', 'html', 'css', 'tailwind', 'ui']],
  ['fullstack', ['react', 'node', 'typescript', 'api', 'database', 'frontend', 'backend', 'web']],
  ['ai', ['llm', 'ml', 'nlp', 'rag', 'qwen', 'model', 'agent', 'python', 'automation']],
  ['ml', ['ai', 'machine', 'learning', 'python', 'model', 'data', 'nlp']],
  ['llm', ['ai', 'model', 'qwen', 'rag', 'prompt', 'agent', 'nlp']],
  ['cloud', ['aws', 'gcp', 'firebase', 'docker', 'kubernetes', 'ci', 'deploy']],
  ['devops', ['docker', 'kubernetes', 'ci', 'cd', 'github', 'deploy', 'linux']],
  ['cgpa', ['gpa', 'grade', 'grades', 'score', 'percentage', 'btech', 'degree', 'academic']],
  ['gpa', ['cgpa', 'grade', 'grades', 'score', 'percentage', 'btech', 'degree']],
  ['graduation', ['degree', 'bachelor', 'btech', 'university', 'college', '2025', '2026', '2024']],
  ['degree', ['bachelor', 'btech', 'bsc', 'be', 'mca', 'computer', 'university', 'college']],
  ['project', ['built', 'architected', 'developed', 'created', 'app', 'system', 'platform']],
  ['why', ['summary', 'project', 'projects', 'experience', 'skills', 'built', 'impact']],
  ['hire', ['summary', 'experience', 'projects', 'skills', 'delivered', 'built']],
]);

function expandQuestionTokens(qTokens: readonly string[]): { exact: Set<string>; synonyms: Set<string> } {
  const exact = new Set(qTokens);
  const synonyms = new Set<string>();
  for (const token of qTokens) {
    const mapped = SYNONYM_MAP.get(token);
    if (mapped) {
      for (const s of mapped) {
        if (!exact.has(s)) synonyms.add(s);
      }
    }
  }
  return { exact, synonyms };
}

function focusRelevantLines(content: string, exact: Set<string>, synonyms: Set<string>): string {
  const trimmed = content.trim();
  if (trimmed.length <= 650) return trimmed;
  const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length <= 3) return trimmed.slice(0, 650);

  const header = lines[0].endsWith(':') ? lines[0] : '';
  const bodyLines = header ? lines.slice(1) : lines;
  const ranked = bodyLines.map((line, index) => {
    const lineTokens = tokenize(line);
    let score = 0;
    for (const lt of lineTokens) {
      if (exact.has(lt)) score += 2;
      else if (synonyms.has(lt)) score += 1;
    }
    return { line, index, score };
  });

  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  const picked: { line: string; index: number }[] = [];
  let charBudget = header ? header.length + 1 : 0;
  for (const item of ranked) {
    if (picked.length > 0 && item.score === 0 && charBudget > 320) break;
    if (charBudget + item.line.length + 1 > 650 && picked.length > 0) continue;
    picked.push({ line: item.line, index: item.index });
    charBudget += item.line.length + 1;
  }
  picked.sort((a, b) => a.index - b.index);
  const joined = picked.map((p) => p.line).join('\n');
  return header ? `${header}\n${joined}` : joined;
}

/**
 * Finds the top relevant resume context chunks for a given question with synonym expansion
 * and semantic section boosting.
 */
export function findRelevantResumeContext(
  question: string,
  chunks: ResumeChunk[] | string[],
  maxChunks = 3
): string {
  if (!chunks || chunks.length === 0) return '';

  const qLower = question.toLowerCase();
  const qTokens = tokenize(question);
  if (qTokens.length === 0) {
    const first = chunks[0];
    return typeof first === 'string' ? first : first.content;
  }

  const { exact, synonyms } = expandQuestionTokens(qTokens);

  const scored = chunks.map((chunk) => {
    const content = typeof chunk === 'string' ? chunk : chunk.content;
    const keywords = typeof chunk === 'string' ? new Set(tokenize(content)) : chunk.keywords;
    const section = typeof chunk === 'string' ? 'general' : chunk.section;

    let score = 0;
    for (const token of exact) {
      if (keywords.has(token)) {
        score += 2;
      } else if (token.length >= 5) {
        const stem = token.slice(0, 5);
        for (const kw of keywords) {
          if (kw.startsWith(stem)) {
            score += 1;
            break;
          }
        }
      }
    }
    for (const syn of synonyms) {
      if (keywords.has(syn)) {
        score += 1;
      }
    }

    // Section relevance boost based on question intent
    if ((section === 'summary') && /summary|bio|about|overview|profile|hire|introduce/i.test(qLower)) {
      score += 6;
    } else if ((section === 'education') && /degree|university|college|school|c?gpa|major|study|graduat|academic/i.test(qLower)) {
      score += 5;
    } else if ((section === 'experience') && /experience|work|company|employer|role|title|responsib|intern/i.test(qLower)) {
      score += 5;
    } else if ((section === 'skills') && /skill|tech|framework|language|tool|proficien|python|react|java|stack/i.test(qLower)) {
      score += 5;
    } else if ((section === 'projects') && /project|portfolio|built|architected|deliver|intern|hire/i.test(qLower)) {
      score += 6;
    } else if ((section === 'references') && /reference|referee|supervisor/i.test(qLower)) {
      score += 6;
    } else if ((section === 'coursework') && /coursework|course|subject|class/i.test(qLower)) {
      score += 6;
    } else if ((section === 'auth') && /visa|sponsor|citizen|legal|authoriz/i.test(qLower)) {
      score += 4;
    }

    return { content, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const top = scored.slice(0, maxChunks).filter((s) => s.score > 0 || scored[0].score === 0);
  return top.map((s) => focusRelevantLines(s.content, exact, synonyms)).join('\n\n');
}
