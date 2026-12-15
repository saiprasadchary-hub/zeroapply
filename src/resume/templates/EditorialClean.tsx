import React from 'react';
import type { ResumeDocument, ResumeSectionKey } from '../types';
import { DEFAULT_SECTION_ORDER } from '../types';
import { renderFormattedText } from '../documentEditor/markdownParser';

interface TemplateProps {
  document: ResumeDocument;
}

export const EditorialClean: React.FC<TemplateProps> = ({ document }) => {
  const { contact, summary, experience, education, skills, projects, certifications, customSections, settings } = document;
  const accentColor = settings.accentColor || '#0f172a';
  const sectionOrder = settings.sectionOrder || DEFAULT_SECTION_ORDER;

  const fontClass =
    settings.fontFamily === 'serif'
      ? 'font-serif'
      : settings.fontFamily === 'mono'
      ? 'font-mono'
      : 'font-sans';

  const spacingClass =
    settings.fontSize === 'compact'
      ? 'text-[11px] leading-snug space-y-3'
      : settings.fontSize === 'spacious'
      ? 'text-[12.5px] leading-relaxed space-y-5'
      : 'text-[11.5px] leading-normal space-y-4';

  const allSkillGroups = [
    { name: 'Languages', list: skills.languages },
    { name: 'Frontend', list: skills.frontend },
    { name: 'Backend & APIs', list: skills.backend },
    { name: 'Databases', list: skills.databases },
    { name: 'Cloud & DevOps', list: skills.cloudDevops },
    { name: 'Tools', list: skills.tools },
    { name: 'Other', list: skills.custom },
  ].filter((g) => g.list && g.list.length > 0);

  const renderSectionTitle = (title: string) => (
    <div className="flex items-center gap-2 pb-1 border-b border-zinc-200">
      <span className="h-1.5 w-5 rounded-full shrink-0" style={{ backgroundColor: accentColor }} />
      <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-900">{title}</h2>
    </div>
  );

  const renderSection = (key: ResumeSectionKey) => {
    switch (key) {
      case 'summary':
        if (!summary || !summary.trim()) return null;
        return (
          <div key="summary" className="space-y-1.5">
            {renderSectionTitle('Profile')}
            <p className="text-zinc-700 leading-relaxed">{renderFormattedText(summary)}</p>
          </div>
        );

      case 'experience':
        if (!experience || experience.length === 0) return null;
        return (
          <div key="experience" className="space-y-2.5">
            {renderSectionTitle('Work Experience')}
            <div className="space-y-3">
              {experience.map((exp) => (
                <div key={exp.id} className="space-y-1 pl-3 border-l-2 border-zinc-200">
                  <div className="flex items-baseline justify-between gap-2 flex-wrap">
                    <div>
                      <span className="font-bold text-zinc-900">{exp.role}</span>
                      <span className="text-zinc-600 font-medium"> • {exp.company}</span>
                    </div>
                    <span className="text-[10.5px] font-medium text-zinc-500">
                      {exp.startDate} – {exp.current ? 'Present' : exp.endDate}
                      {exp.location ? ` • ${exp.location}` : ''}
                    </span>
                  </div>
                  {exp.bullets.length > 0 && (
                    <ul className="list-disc list-outside pl-4 space-y-0.5 text-zinc-700">
                      {exp.bullets.filter((b) => b.trim()).map((bullet, idx) => (
                        <li key={idx} className="leading-relaxed">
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
          <div key="skills" className="space-y-2">
            {renderSectionTitle('Core Skills')}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
              {allSkillGroups.map((grp) => (
                <div key={grp.name}>
                  <span className="font-semibold text-zinc-900">{grp.name}: </span>
                  <span className="text-zinc-700">{grp.list.join(', ')}</span>
                </div>
              ))}
            </div>
          </div>
        );

      case 'projects':
        if (!projects || projects.length === 0) return null;
        return (
          <div key="projects" className="space-y-2">
            {renderSectionTitle('Selected Projects')}
            <div className="space-y-2">
              {projects.map((proj) => (
                <div key={proj.id} className="space-y-0.5 pl-3 border-l-2 border-zinc-200">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-bold text-zinc-900">{proj.name}</span>
                    {proj.url && (
                      <a
                        href={proj.url.startsWith('http') ? proj.url : `https://${proj.url}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10.5px] underline text-zinc-500"
                      >
                        {proj.url.replace(/^https?:\/\//, '')}
                      </a>
                    )}
                  </div>
                  {proj.bullets.length > 0 && (
                    <ul className="list-disc list-outside pl-4 space-y-0.5 text-zinc-700">
                      {proj.bullets.filter((b) => b.trim()).map((bullet, idx) => (
                        <li key={idx} className="leading-relaxed">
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
          <div key="education" className="space-y-2">
            {renderSectionTitle('Education')}
            <div className="space-y-1.5">
              {education.map((edu) => (
                <div key={edu.id} className="flex items-baseline justify-between gap-2 flex-wrap">
                  <div>
                    <div className="font-bold text-zinc-900">{edu.institution}</div>
                    {edu.degree && <div className="text-zinc-600 text-[11px]">{edu.degree}</div>}
                  </div>
                  <span className="text-[10.5px] text-zinc-500 font-medium">{edu.graduationYear}</span>
                </div>
              ))}
            </div>
          </div>
        );

      case 'certifications':
        if (!certifications || certifications.length === 0) return null;
        return (
          <div key="certifications" className="space-y-1.5">
            {renderSectionTitle('Certifications')}
            <div className="space-y-1">
              {certifications.map((cert) => (
                <div key={cert.id} className="flex justify-between text-[11px]">
                  <span className="font-semibold text-zinc-900">
                    {cert.name} {cert.issuer ? `• ${cert.issuer}` : ''}
                  </span>
                  <span className="text-zinc-500">{cert.date}</span>
                </div>
              ))}
            </div>
          </div>
        );

      default: {
        const customSec = customSections?.find((s) => s.id === key);
        if (!customSec || !customSec.items?.length) return null;
        return (
          <div key={customSec.id} className="space-y-2">
            {renderSectionTitle(customSec.title)}
            <div className="space-y-2">
              {customSec.items.map((item) => (
                <div key={item.id} className="space-y-0.5 pl-3 border-l-2 border-zinc-200">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-bold text-zinc-900">
                      {item.title}
                      {item.subtitle ? ` | ${item.subtitle}` : ''}
                    </span>
                    {item.date && <span className="text-[10.5px] text-zinc-500">{item.date}</span>}
                  </div>
                  {item.description && <p className="text-zinc-700">{renderFormattedText(item.description)}</p>}
                  {item.bullets?.length > 0 && (
                    <ul className="list-disc list-outside pl-4 space-y-0.5 text-zinc-700">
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
      className={`bg-white text-zinc-900 w-full max-w-[850px] mx-auto shadow-lg border border-zinc-200 print:shadow-none print:border-none overflow-hidden ${fontClass} ${spacingClass}`}
      id="ats-resume-canvas"
    >
      <div className="h-2 w-full" style={{ backgroundColor: accentColor }} />
      <div className="p-7 sm:p-10 pt-5 space-y-4">
        <div className="bg-zinc-50 rounded-xl p-4 border border-zinc-200/80 space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-900">
            {contact.fullName || 'Candidate Name'}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-600">
            {contact.location && <span>{contact.location}</span>}
            {contact.email && <span className="font-medium text-zinc-800">{contact.email}</span>}
            {contact.phone && <span>{contact.phone}</span>}
            {contact.linkedIn && <span>{contact.linkedIn.replace(/^https?:\/\/(www\.)?/, '')}</span>}
            {contact.gitHub && <span>{contact.gitHub.replace(/^https?:\/\/(www\.)?/, '')}</span>}
            {contact.portfolio && <span>{contact.portfolio.replace(/^https?:\/\/(www\.)?/, '')}</span>}
          </div>
        </div>

        {sectionOrder.map((secKey) => renderSection(secKey))}
      </div>
    </div>
  );
};
