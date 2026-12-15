import React from 'react';
import type { ResumeDocument, ResumeSectionKey } from '../types';
import { DEFAULT_SECTION_ORDER } from '../types';
import { renderFormattedText } from '../documentEditor/markdownParser';

interface TemplateProps {
  document: ResumeDocument;
}

export const CompactCrisp: React.FC<TemplateProps> = ({ document }) => {
  const { contact, summary, experience, education, skills, projects, certifications, customSections, settings } = document;
  const accentColor = settings.accentColor || '#0f172a';
  const sectionOrder = settings.sectionOrder || DEFAULT_SECTION_ORDER;

  const fontClass =
    settings.fontFamily === 'serif'
      ? 'font-serif'
      : settings.fontFamily === 'mono'
      ? 'font-mono'
      : 'font-sans';

  const densityClass =
    settings.fontSize === 'spacious'
      ? 'text-[12px] leading-relaxed space-y-4'
      : settings.fontSize === 'compact'
      ? 'text-[10.5px] leading-snug space-y-2.5'
      : 'text-[11px] leading-normal space-y-3';

  const allSkillGroups = [
    { name: 'Languages', list: skills.languages },
    { name: 'Frontend', list: skills.frontend },
    { name: 'Backend & APIs', list: skills.backend },
    { name: 'Databases', list: skills.databases },
    { name: 'Cloud & DevOps', list: skills.cloudDevops },
    { name: 'Tools', list: skills.tools },
    { name: 'Other', list: skills.custom },
  ].filter((g) => g.list && g.list.length > 0);

  const renderSection = (key: ResumeSectionKey) => {
    switch (key) {
      case 'summary':
        if (!summary || !summary.trim()) return null;
        return (
          <div key="summary" className="space-y-1">
            <h2
              className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 bg-zinc-100 text-zinc-900 rounded"
              style={{ borderLeft: `3px solid ${accentColor}` }}
            >
              Summary
            </h2>
            <p className="text-zinc-800 leading-snug">{renderFormattedText(summary)}</p>
          </div>
        );

      case 'experience':
        if (!experience || experience.length === 0) return null;
        return (
          <div key="experience" className="space-y-2">
            <h2
              className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 bg-zinc-100 text-zinc-900 rounded"
              style={{ borderLeft: `3px solid ${accentColor}` }}
            >
              Experience
            </h2>
            <div className="space-y-2">
              {experience.map((exp) => (
                <div key={exp.id} className="space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2 flex-wrap">
                    <span className="font-bold text-zinc-900">
                      {exp.role} <span className="font-medium text-zinc-600">— {exp.company}</span>
                    </span>
                    <span className="text-[10px] font-semibold text-zinc-600">
                      {exp.startDate} – {exp.current ? 'Present' : exp.endDate}
                      {exp.location ? ` • ${exp.location}` : ''}
                    </span>
                  </div>
                  {exp.bullets.length > 0 && (
                    <ul className="list-disc list-outside pl-4 space-y-0.5 text-zinc-800">
                      {exp.bullets.filter((b) => b.trim()).map((bullet, idx) => (
                        <li key={idx} className="leading-snug">
                          {renderFormattedText(bullet)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        );

      case 'skills':
        if (allSkillGroups.length === 0) return null;
        return (
          <div key="skills" className="space-y-1">
            <h2
              className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 bg-zinc-100 text-zinc-900 rounded"
              style={{ borderLeft: `3px solid ${accentColor}` }}
            >
              Skills
            </h2>
            <div className="grid grid-cols-1 gap-0.5 text-[10.5px]">
              {allSkillGroups.map((grp) => (
                <div key={grp.name}>
                  <span className="font-bold text-zinc-900">{grp.name}: </span>
                  <span className="text-zinc-800">{grp.list.join(', ')}</span>
                </div>
              ))}
            </div>
          </div>
        );

      case 'projects':
        if (!projects || projects.length === 0) return null;
        return (
          <div key="projects" className="space-y-1.5">
            <h2
              className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 bg-zinc-100 text-zinc-900 rounded"
              style={{ borderLeft: `3px solid ${accentColor}` }}
            >
              Projects
            </h2>
            <div className="space-y-1.5">
              {projects.map((proj) => (
                <div key={proj.id} className="space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-bold text-zinc-900">{proj.name}</span>
                    {proj.url && (
                      <a
                        href={proj.url.startsWith('http') ? proj.url : `https://${proj.url}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10px] underline text-zinc-600"
                      >
                        {proj.url.replace(/^https?:\/\//, '')}
                      </a>
                    )}
                  </div>
                  {proj.bullets.length > 0 && (
                    <ul className="list-disc list-outside pl-4 space-y-0.5 text-zinc-800">
                      {proj.bullets.filter((b) => b.trim()).map((bullet, idx) => (
                        <li key={idx} className="leading-snug">
                          {renderFormattedText(bullet)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        );

      case 'education':
        if (!education || education.length === 0) return null;
        return (
          <div key="education" className="space-y-1.5">
            <h2
              className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 bg-zinc-100 text-zinc-900 rounded"
              style={{ borderLeft: `3px solid ${accentColor}` }}
            >
              Education
            </h2>
            <div className="space-y-1">
              {education.map((edu) => (
                <div key={edu.id} className="flex items-baseline justify-between gap-2 flex-wrap">
                  <div>
                    <span className="font-bold text-zinc-900">{edu.institution}</span>
                    {edu.degree && <span className="text-zinc-700"> — {edu.degree}</span>}
                  </div>
                  <span className="text-[10px] font-semibold text-zinc-600">{edu.graduationYear}</span>
                </div>
              ))}
            </div>
          </div>
        );

      case 'certifications':
        if (!certifications || certifications.length === 0) return null;
        return (
          <div key="certifications" className="space-y-1">
            <h2
              className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 bg-zinc-100 text-zinc-900 rounded"
              style={{ borderLeft: `3px solid ${accentColor}` }}
            >
              Certifications
            </h2>
            <div className="grid grid-cols-1 gap-0.5 text-[10.5px]">
              {certifications.map((cert) => (
                <div key={cert.id} className="flex justify-between">
                  <span className="font-semibold text-zinc-900">
                    {cert.name} {cert.issuer ? `— ${cert.issuer}` : ''}
                  </span>
                  <span className="text-zinc-600">{cert.date}</span>
                </div>
              ))}
            </div>
          </div>
        );

      default: {
        const customSec = customSections?.find((s) => s.id === key);
        if (!customSec || !customSec.items?.length) return null;
        return (
          <div key={customSec.id} className="space-y-1.5">
            <h2
              className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 bg-zinc-100 text-zinc-900 rounded"
              style={{ borderLeft: `3px solid ${accentColor}` }}
            >
              {customSec.title}
            </h2>
            <div className="space-y-1.5">
              {customSec.items.map((item) => (
                <div key={item.id} className="space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-bold text-zinc-900">
                      {item.title}
                      {item.subtitle ? ` | ${item.subtitle}` : ''}
                    </span>
                    {item.date && <span className="text-[10px] text-zinc-600">{item.date}</span>}
                  </div>
                  {item.description && <p className="text-zinc-800">{renderFormattedText(item.description)}</p>}
                  {item.bullets?.length > 0 && (
                    <ul className="list-disc list-outside pl-4 space-y-0.5 text-zinc-800">
                      {item.bullets.map((b, idx) => (
                        <li key={idx}>{renderFormattedText(b)}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      }
    }
  };

  return (
    <div
      className={`bg-white text-zinc-900 w-full max-w-[850px] mx-auto p-6 sm:p-8 shadow-lg border border-zinc-200 print:shadow-none print:border-none print:p-0 ${fontClass} ${densityClass}`}
      id="ats-resume-canvas"
    >
      <div className="pb-2.5 border-b-2" style={{ borderColor: accentColor }}>
        <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-zinc-900">
          {contact.fullName || 'Candidate Name'}
        </h1>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px] text-zinc-600 mt-1">
          {contact.location && <span>{contact.location}</span>}
          {contact.email && <span>• {contact.email}</span>}
          {contact.phone && <span>• {contact.phone}</span>}
          {contact.linkedIn && <span>• {contact.linkedIn.replace(/^https?:\/\/(www\.)?/, '')}</span>}
          {contact.gitHub && <span>• {contact.gitHub.replace(/^https?:\/\/(www\.)?/, '')}</span>}
          {contact.portfolio && <span>• {contact.portfolio.replace(/^https?:\/\/(www\.)?/, '')}</span>}
        </div>
      </div>

      {sectionOrder.map((secKey) => renderSection(secKey))}
    </div>
  );
};
