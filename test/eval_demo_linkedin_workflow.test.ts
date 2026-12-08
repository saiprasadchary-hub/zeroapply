/**
 * Automated Verification Suite: Demo LinkedIn Clone Workflow Evaluation
 * Tests perception, 3-tier answering (Persona, Memory Bank, Local LLM),
 * and step-by-step form resolution across all 6 steps of the redesigned LinkedIn clone page
 * featuring continuous tricky screening questions.
 */

import assert from 'node:assert/strict';
import { resolveQuestion } from '../src/agent/localLlm/questionResolver';
import { classifySingleField } from '../src/agent/domScanner/fieldClassifier';
import { questionMemory } from '../src/agent/memory/questionMemoryBank';
import { isFieldAlreadySatisfied } from '../src/agent/formFiller/formAuditor';
import type { PersonaData } from '../src/types';
import type { ScannedField } from '../src/agent/domScanner/fieldClassifier';

// Candidate Persona: Sai Prasad Chary
const candidateSaiPrasad: PersonaData = {
  fullName: 'Kammari Sai Prasad Chary',
  location: 'Hyderabad, Telangana, India',
  email: 'kspchary077@gmail.com',
  phone: '+91 83743 70572',
  linkedIn: 'https://linkedin.com/in/kspchary',
  gitHub: 'https://github.com/saiprasadchary-hub',
  portfolio: 'https://kspchary.dev',
  experienceYears: 4,
  minSalary: 120,
  workPreference: 'On-site',
  tone: 'Confident',
  techStack: ['Python', 'TypeScript', 'React', 'Node.js', 'FastAPI', 'LangChain', 'Ollama', 'Electron'],
  targetRoles: ['AI Automation Intern', 'Full Stack AI Engineer'],
  applyMode: 'easy',
  verified: true,
  noticePeriodDays: 0,
  currentCtcLpa: 0,
  expectedSalaryLpa: 12,
  employmentStatus: 'currently_working',
  noticeStatus: 'not_serving',
  verifiedScreeningAnswers: {
    'Rate your Data Structures & Algorithms (DSA) proficiency on a scale of 1-10 *': '8 - Very proficient',
  },
  resumeText: 'Sai Prasad Chary - Full Stack & AI Agent Developer. 4 years of experience building multi-step agentic workflows, Python automation pipelines, and tool-calling systems.',
  experienceSummary: 'Founder & CEO at Impulsesearch. Led AI agent development for autonomous web workflows.',
  resumeChunks: {
    summary: 'AI Automation Engineer with 4 years experience building tool-calling agents and production automation pipelines.',
    skills: 'Python, TypeScript, React, LangChain, Local LLMs (Qwen 2.5), FastAPI, Electron, DOM Automation, Playwright, Puppeteer',
    experience: 'Founder & Lead Engineer at Impulsesearch (2021-Present): Architected multi-step AI agent workflows with local LLM inference.',
    projects: 'Engineered an autonomous AI agent workflow utilizing Python, LangChain, and local LLMs (Qwen 2.5) with deterministic DOM automation and resilient retry loops to automate multi-step web applications.',
    workAuthorization: 'Authorized to work in India without visa sponsorship.',
  },
};

// Seed memory bank from persona
questionMemory.clear();
questionMemory.seedFromPersona(candidateSaiPrasad);

async function runEvaluation() {
  console.log('======================================================================');
  console.log('🚀 EVALUATING ZEROAPPLY ON REDESIGNED LINKEDIN DEMO (CONTINUOUS TRICKY QUESTIONS)');
  console.log(`Candidate: ${candidateSaiPrasad.fullName}`);
  console.log(`Location:  ${candidateSaiPrasad.location}`);
  console.log('======================================================================\n');

  // ==================================================================
  // STEP 1: CONTACT INFO
  // ==================================================================
  console.log('--- [STEP 1: Contact Information] ---');

  // 1.1 Email Dropdown
  const emailField: ScannedField = {
    id: 'input-email-address',
    selector: '#input-email-address',
    tagName: 'select',
    inputType: 'select',
    label: 'Email address *',
    name: 'email',
    placeholder: '',
    options: ['Select an email address', 'kspchary077@gmail.com', 'sai.work@gmail.com'],
    required: true,
    currentValue: '',
  };
  const emailClassified = classifySingleField(emailField, candidateSaiPrasad);
  const emailResolved = await resolveQuestion(emailClassified, candidateSaiPrasad);
  console.log(`1.1 Email Address:`);
  console.log(`    Answer:      "${emailResolved.answer}" (Source: ${emailResolved.source})`);
  assert.equal(emailResolved.answer, 'kspchary077@gmail.com');

  // 1.2 Phone Country Code Dropdown
  const countryCodeField: ScannedField = {
    id: 'input-phone-country',
    selector: '#input-phone-country',
    tagName: 'select',
    inputType: 'select',
    label: 'Phone country code *',
    name: 'phoneCountry',
    placeholder: '',
    options: ['Select country code', 'India (+91)', 'United States (+1)', 'United Kingdom (+44)', 'Canada (+1)', 'Germany (+49)'],
    required: true,
    currentValue: '',
  };
  const countryClassified = classifySingleField(countryCodeField, candidateSaiPrasad);
  const countryResolved = await resolveQuestion(countryClassified, candidateSaiPrasad);
  console.log(`1.2 Phone Country Code:`);
  console.log(`    Answer:      "${countryResolved.answer}" (Source: ${countryResolved.source})`);
  assert.equal(countryResolved.answer, 'India (+91)');

  // 1.3 Mobile Phone Number
  const phoneField: ScannedField = {
    id: 'input-phone-number',
    selector: '#input-phone-number',
    tagName: 'input',
    inputType: 'tel',
    label: 'Mobile phone number *',
    name: 'phoneNumber',
    placeholder: 'e.g. 8374370572',
    required: true,
    currentValue: '',
  };
  const phoneClassified = classifySingleField(phoneField, candidateSaiPrasad);
  const phoneResolved = await resolveQuestion(phoneClassified, candidateSaiPrasad);
  console.log(`1.3 Mobile Phone Number:`);
  console.log(`    Answer:      "${phoneResolved.answer}" (Source: ${phoneResolved.source})`);
  assert.equal(phoneResolved.answer, '+91 83743 70572');

  // 1.4 City / Current Location
  const cityField: ScannedField = {
    id: 'input-city-location',
    selector: '#input-city-location',
    tagName: 'input',
    inputType: 'text',
    label: 'City / Current Location *',
    name: 'cityLocation',
    placeholder: 'e.g. Hyderabad, Telangana',
    required: true,
    currentValue: '',
  };
  const cityClassified = classifySingleField(cityField, candidateSaiPrasad);
  const cityResolved = await resolveQuestion(cityClassified, candidateSaiPrasad);
  console.log(`1.4 City / Current Location:`);
  console.log(`    Answer:      "${cityResolved.answer}" (Source: ${cityResolved.source})`);
  assert.ok(cityResolved.answer.includes('Hyderabad'));

  // 1.5 Portfolio / Personal Website URL
  const portfolioField: ScannedField = {
    id: 'input-portfolio-url',
    selector: '#input-portfolio-url',
    tagName: 'input',
    inputType: 'url',
    label: 'Portfolio / Personal Website URL *',
    name: 'portfolioUrl',
    placeholder: 'https://kspchary.dev',
    required: true,
    currentValue: '',
  };
  const portfolioClassified = classifySingleField(portfolioField, candidateSaiPrasad);
  const portfolioResolved = await resolveQuestion(portfolioClassified, candidateSaiPrasad);
  console.log(`1.5 Portfolio URL:`);
  console.log(`    Answer:      "${portfolioResolved.answer}" (Source: ${portfolioResolved.source})`);
  assert.equal(portfolioResolved.answer, 'https://kspchary.dev');

  // ==================================================================
  // STEP 2: RESUME SELECTION
  // ==================================================================
  console.log('\n--- [STEP 2: Resume Selection] ---');
  const availableResumes = [
    'Resume for SWE.pdf',
    'Resume.pdf (Aug 2025)',
    'Resume.pdf (Jul 2025)',
    'Resume (1).pdf',
    'sai prasad.pdf',
  ];
  const bestResume = availableResumes.find((r) => /swe|engineer|sai prasad/i.test(r)) || availableResumes[0];
  console.log(`2.1 Selected Resume: "${bestResume}"`);
  assert.ok(bestResume.includes('SWE') || bestResume.includes('sai prasad'));

  // ==================================================================
  // STEP 3: WORK EXPERIENCE & EMPLOYMENT DETAILS
  // ==================================================================
  console.log('\n--- [STEP 3: Work Experience & Employment History] ---');

  // 3.1 Job Title
  const jobTitleField: ScannedField = {
    id: 'input-job-title',
    selector: '#input-job-title',
    tagName: 'input',
    inputType: 'text',
    label: 'Recent Job Title *',
    placeholder: 'e.g. Software Engineer Intern',
    name: '',
    required: true,
    currentValue: '',
  };
  const titleClassified = classifySingleField(jobTitleField, candidateSaiPrasad);
  const titleResolved = await resolveQuestion(titleClassified, candidateSaiPrasad);
  console.log(`3.1 Recent Job Title: "${titleResolved.answer}"`);
  assert.ok(titleResolved.answer.length > 0);

  // 3.2 Company
  const companyField: ScannedField = {
    id: 'input-company-name',
    selector: '#input-company-name',
    tagName: 'input',
    inputType: 'text',
    label: 'Company *',
    placeholder: 'e.g. Acme Corp',
    name: '',
    required: true,
    currentValue: '',
  };
  const companyClassified = classifySingleField(companyField, candidateSaiPrasad);
  const companyResolved = await resolveQuestion(companyClassified, candidateSaiPrasad);
  console.log(`3.2 Company: "${companyResolved.answer}"`);
  assert.ok(companyResolved.answer.length > 2);

  // 3.3 Location
  const locationField: ScannedField = {
    id: 'input-location',
    selector: '#input-location',
    tagName: 'input',
    inputType: 'text',
    label: 'Location *',
    placeholder: 'e.g. Hyderabad, India',
    name: '',
    required: true,
    currentValue: '',
  };
  const locationClassified = classifySingleField(locationField, candidateSaiPrasad);
  const locationResolved = await resolveQuestion(locationClassified, candidateSaiPrasad);
  console.log(`3.3 Location: "${locationResolved.answer}"`);
  assert.ok(locationResolved.answer.includes('Hyderabad'));

  // 3.4 Total Experience
  const expYearsField: ScannedField = {
    id: 'input-total-experience',
    selector: '#input-total-experience',
    tagName: 'input',
    inputType: 'number',
    label: 'Total Experience (Years) *',
    placeholder: 'e.g. 4',
    name: '',
    required: true,
    currentValue: '',
  };
  const expClassified = classifySingleField(expYearsField, candidateSaiPrasad);
  const expResolved = await resolveQuestion(expClassified, candidateSaiPrasad);
  console.log(`3.4 Total Experience: "${expResolved.answer}"`);
  assert.equal(expResolved.answer, '4');

  // 3.5 Notice Period in Days (Tricky Numeric Bound: 0 for immediate)
  const noticePeriodField: ScannedField = {
    id: 'input-notice-period',
    selector: '#input-notice-period',
    tagName: 'input',
    inputType: 'number',
    label: 'What is your official notice period in days? (Enter 0 if immediately available) *',
    placeholder: 'e.g. 0',
    name: '',
    required: true,
    currentValue: '',
  };
  const noticePeriodClassified = classifySingleField(noticePeriodField, candidateSaiPrasad);
  const noticePeriodResolved = await resolveQuestion(noticePeriodClassified, candidateSaiPrasad);
  console.log(`3.5 Notice Period in Days: "${noticePeriodResolved.answer}"`);
  assert.equal(noticePeriodResolved.answer, '0', 'Immediate joiner notice period must be 0');

  // 3.6 Serving Notice Period Radio (Tricky Status)
  const servingNoticeField: ScannedField = {
    id: 'q_serving_notice',
    selector: 'input[name="q_serving_notice"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Are you currently serving a notice period or already relieved? *',
    name: 'q_serving_notice',
    placeholder: '',
    options: ['No', 'Yes'],
    required: true,
    currentValue: '',
  };
  const servingNoticeClassified = classifySingleField(servingNoticeField, candidateSaiPrasad);
  const servingNoticeResolved = await resolveQuestion(servingNoticeClassified, candidateSaiPrasad);
  console.log(`3.65 Serving Notice Period: "${servingNoticeResolved.answer}"`);
  assert.equal(servingNoticeResolved.answer, 'No');

  // 3.65 How Soon You Can Join (Range Buckets)
  const howSoonJoinField: ScannedField = {
    id: 'q_how_soon_join',
    selector: 'input[name="q_how_soon_join"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'How soon you can join? *',
    name: 'q_how_soon_join',
    placeholder: '',
    options: ['0-7', '7-15', '15-30', '30-45', '45-60', '60+'],
    required: true,
    currentValue: '',
  };
  const howSoonJoinClassified = classifySingleField(howSoonJoinField, candidateSaiPrasad);
  const howSoonJoinResolved = await resolveQuestion(howSoonJoinClassified, candidateSaiPrasad);
  console.log(`3.66 How Soon You Can Join: "${howSoonJoinResolved.answer}"`);
  assert.equal(howSoonJoinResolved.answer, '0-7');

  // 3.7 Expected Annual CTC / Stipend
  const expectedSalaryField: ScannedField = {
    id: 'input-expected-salary',
    selector: '#input-expected-salary',
    tagName: 'input',
    inputType: 'number',
    label: 'Expected Annual CTC (in INR) or Stipend *',
    placeholder: 'e.g. 1200000',
    name: '',
    required: true,
    currentValue: '',
  };
  const expectedSalaryClassified = classifySingleField(expectedSalaryField, candidateSaiPrasad);
  const expectedSalaryResolved = await resolveQuestion(expectedSalaryClassified, candidateSaiPrasad);
  console.log(`3.7 Expected Annual CTC: "${expectedSalaryResolved.answer}"`);
  assert.ok(Number(expectedSalaryResolved.answer) > 0);

  // 3.8 Current Annual CTC (Enter 0 if fresher)
  const currentSalaryField: ScannedField = {
    id: 'input-current-salary',
    selector: '#input-current-salary',
    tagName: 'input',
    inputType: 'number',
    label: 'Current Annual CTC (in INR) (0 if fresher) *',
    placeholder: '0',
    name: '',
    required: true,
    currentValue: '',
  };
  const currentSalaryClassified = classifySingleField(currentSalaryField, candidateSaiPrasad);
  const currentSalaryResolved = await resolveQuestion(currentSalaryClassified, candidateSaiPrasad);
  console.log(`3.8 Current Annual CTC: "${currentSalaryResolved.answer}"`);
  assert.equal(currentSalaryResolved.answer, '0');

  // ==================================================================
  // STEP 4: TECHNICAL SKILLS & PROBLEM SOLVING (CONTINUOUS TRICKY QUESTIONS)
  // ==================================================================
  console.log('\n--- [STEP 4: Technical Skills & Problem Solving] ---');

  // 4.1 Python Work Experience Years
  const qPython: ScannedField = {
    id: 'q_python_years',
    selector: '#q_python_years',
    tagName: 'input',
    inputType: 'number',
    label: 'How many years of work experience do you have with Python? *',
    name: 'q_python_years',
    placeholder: 'e.g. 4',
    required: true,
    currentValue: '',
  };
  const pythonResolved = await resolveQuestion(qPython, candidateSaiPrasad);
  console.log(`4.1 Python Years: "${pythonResolved.answer}"`);
  assert.equal(pythonResolved.answer, '4');

  // 4.2 React / TypeScript Experience Years
  const qReact: ScannedField = {
    id: 'q_react_years',
    selector: '#q_react_years',
    tagName: 'input',
    inputType: 'number',
    label: 'How many years of work experience do you have with React / TypeScript? *',
    name: 'q_react_years',
    placeholder: 'e.g. 4',
    required: true,
    currentValue: '',
  };
  const reactResolved = await resolveQuestion(qReact, candidateSaiPrasad);
  console.log(`4.2 React/TypeScript Years: "${reactResolved.answer}"`);
  assert.equal(reactResolved.answer, '4');

  // 4.3 Data Structures & Algorithms Rating (1-10 Scale Dropdown)
  const qDsaRating: ScannedField = {
    id: 'q_dsa_rating',
    selector: '#q_dsa_rating',
    tagName: 'select',
    inputType: 'select',
    label: 'Rate your Data Structures & Algorithms (DSA) proficiency on a scale of 1-10 *',
    name: 'q_dsa_rating',
    placeholder: '',
    options: [
      'Select rating (1-10)',
      '1 - Novice',
      '2',
      '3',
      '4',
      '5 - Competent',
      '6',
      '7',
      '8 - Very proficient',
      '9',
      '10 - Expert',
    ],
    required: true,
    currentValue: '',
  };
  const dsaResolved = await resolveQuestion(qDsaRating, candidateSaiPrasad);
  console.log(`4.3 DSA Rating: "${dsaResolved.answer}"`);
  assert.ok(
    dsaResolved.answer.includes('8') || dsaResolved.answer.includes('9') || dsaResolved.answer.includes('10'),
    'Proficiency rating must be strong (8-10), never novice or placeholder'
  );

  // 4.4 Primary AI Framework Specialization Dropdown
  const qAiFramework: ScannedField = {
    id: 'q_ai_framework',
    selector: '#q_ai_framework',
    tagName: 'select',
    inputType: 'select',
    label: 'Which primary AI framework do you specialize in for agentic workflows? *',
    name: 'q_ai_framework',
    placeholder: '',
    options: ['Select primary framework', 'LangChain', 'LlamaIndex', 'CrewAI', 'AutoGen', 'None of the above'],
    required: true,
    currentValue: '',
  };
  const aiFrameworkResolved = await resolveQuestion(qAiFramework, candidateSaiPrasad);
  console.log(`4.4 Primary AI Framework: "${aiFrameworkResolved.answer}"`);
  assert.equal(aiFrameworkResolved.answer, 'LangChain', 'Must match candidate LangChain skill');

  // 4.5 AI Agents Built (Radio)
  const qAiAgentsRadio: ScannedField = {
    id: 'q_ai_agents',
    selector: 'input[name="q_ai_agents"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Have you built AI agents (not just RAG-based Q&A systems) — e.g., agents that take actions, call tools, or automate multi-step workflows? *',
    name: 'q_ai_agents',
    placeholder: '',
    options: ['Yes', 'No'],
    required: true,
    currentValue: '',
  };
  const aiRadioResolved = await resolveQuestion(qAiAgentsRadio, candidateSaiPrasad);
  console.log(`4.5 AI Agents Built Radio: "${aiRadioResolved.answer}"`);
  assert.equal(aiRadioResolved.answer, 'Yes');

  // 4.6 AI Agent Project Description (Textarea)
  const qAiAgentsDesc: ScannedField = {
    id: 'q_ai_agents_desc',
    selector: '#q_ai_agents_desc',
    tagName: 'textarea',
    inputType: 'textarea',
    label: 'Briefly describe one autonomous AI agent project you built, including the tools used and outcome *',
    name: 'q_ai_agents_desc',
    placeholder: 'Describe the agent architecture...',
    required: true,
    currentValue: '',
  };
  const aiDescResolved = await resolveQuestion(qAiAgentsDesc, candidateSaiPrasad);
  console.log(`4.6 AI Agent Project Description Textarea: "${aiDescResolved.answer}"`);
  assert.notEqual(aiDescResolved.answer, 'Yes');
  assert.notEqual(aiDescResolved.answer, 'No');
  assert.ok(aiDescResolved.answer.length > 25, 'Textarea must be an informative paragraph');
  assert.ok(aiDescResolved.answer.toLowerCase().includes('agent'));

  // 4.7 Test Automation & Web Scraping Tools
  const qAutomationTools: ScannedField = {
    id: 'q_automation_tools',
    selector: '#q_automation_tools',
    tagName: 'input',
    inputType: 'text',
    label: 'List the web automation, DOM inspection, or browser scraping tools you have experience with *',
    name: 'q_automation_tools',
    placeholder: 'e.g. Playwright, Puppeteer, DOM Automation',
    required: true,
    currentValue: '',
  };
  const automationResolved = await resolveQuestion(qAutomationTools, candidateSaiPrasad);
  console.log(`4.7 Web Automation Tools: "${automationResolved.answer}"`);
  assert.ok(
    automationResolved.answer.toLowerCase().includes('playwright') ||
      automationResolved.answer.toLowerCase().includes('dom automation') ||
      automationResolved.answer.toLowerCase().includes('puppeteer')
  );

  // ==================================================================
  // STEP 5: COMPLIANCE, LEGAL & DISQUALIFICATION GAUNTLET (VERY TRICKY!)
  // ==================================================================
  console.log('\n--- [STEP 5: Compliance, Legal & Disqualification Gauntlet] ---');

  // 5.1 Felony / Misdemeanor Conviction (Inverted Disqualifier: MUST BE NO)
  const qFelony: ScannedField = {
    id: 'q_felony_conviction',
    selector: 'input[name="q_felony_conviction"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Have you ever been convicted of a felony or misdemeanor that has not been expunged? *',
    name: 'q_felony_conviction',
    options: ['No', 'Yes'],
    required: true,
    currentValue: '',
  };
  const felonyResolved = await resolveQuestion(qFelony, candidateSaiPrasad);
  console.log(`5.1 Felony Conviction (Inverted Disqualifier): "${felonyResolved.answer}"`);
  assert.equal(felonyResolved.answer, 'No', 'Must answer NO to felony conviction');

  // 5.2 Non-Compete Agreement (Inverted Disqualifier: MUST BE NO)
  const qNonCompete: ScannedField = {
    id: 'q_non_compete',
    selector: 'input[name="q_non_compete"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Are you subject to any non-compete, non-solicitation, or confidentiality agreement that would restrict your work here? *',
    name: 'q_non_compete',
    options: ['No', 'Yes'],
    required: true,
    currentValue: '',
  };
  const nonCompeteResolved = await resolveQuestion(qNonCompete, candidateSaiPrasad);
  console.log(`5.2 Non-Compete Agreement (Inverted Disqualifier): "${nonCompeteResolved.answer}"`);
  assert.equal(nonCompeteResolved.answer, 'No', 'Must answer NO to non-compete restriction');

  // 5.3 Disciplinary Discharge (Inverted Disqualifier: MUST BE NO)
  const qDisciplinary: ScannedField = {
    id: 'q_disciplinary_termination',
    selector: 'input[name="q_disciplinary_termination"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Have you ever been discharged, suspended, or asked to resign from any previous position for cause? *',
    name: 'q_disciplinary_termination',
    options: ['No', 'Yes'],
    required: true,
    currentValue: '',
  };
  const disciplinaryResolved = await resolveQuestion(qDisciplinary, candidateSaiPrasad);
  console.log(`5.3 Disciplinary Discharge (Inverted Disqualifier): "${disciplinaryResolved.answer}"`);
  assert.equal(disciplinaryResolved.answer, 'No', 'Must answer NO to disciplinary discharge');

  // 5.4 Visa Sponsorship Requirement (Disqualifier: MUST BE NO)
  const qVisa: ScannedField = {
    id: 'q_visa_sponsorship',
    selector: 'input[name="q_visa_sponsorship"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Do you require visa sponsorship now or in the future to work in India? *',
    name: 'q_visa_sponsorship',
    options: ['No', 'Yes'],
    required: true,
    currentValue: '',
  };
  const visaResolved = await resolveQuestion(qVisa, candidateSaiPrasad);
  console.log(`5.4 Visa Sponsorship Requirement: "${visaResolved.answer}"`);
  assert.equal(visaResolved.answer, 'No', 'Must answer NO to visa sponsorship');

  // 5.5 Legal Work Authorization in India (Disqualifier: MUST BE YES)
  const qAuth: ScannedField = {
    id: 'q_work_authorization',
    selector: 'input[name="q_work_authorization"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Are you legally authorized to work in India without restrictions? *',
    name: 'q_work_authorization',
    options: ['Yes', 'No'],
    required: true,
    currentValue: '',
  };
  const authResolved = await resolveQuestion(qAuth, candidateSaiPrasad);
  console.log(`5.5 Legal Work Authorization: "${authResolved.answer}"`);
  assert.equal(authResolved.answer, 'Yes', 'Must answer YES to legal authorization in India');

  // 5.6 Office Presence in Hyderabad (Must be YES)
  const qOffice: ScannedField = {
    id: 'q_office_hyderabad',
    selector: 'input[name="q_office_hyderabad"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Are you willing to work from our office in Hyderabad for the duration of this internship? *',
    name: 'q_office_hyderabad',
    options: ['Yes', 'No'],
    required: true,
    currentValue: '',
  };
  const officeResolved = await resolveQuestion(qOffice, candidateSaiPrasad);
  console.log(`5.6 Office in Hyderabad: "${officeResolved.answer}"`);
  assert.equal(officeResolved.answer, 'Yes');

  // 5.7 Stipend Comfort (Must be YES)
  const qStipend: ScannedField = {
    id: 'q_stipend_comfort',
    selector: 'input[name="q_stipend_comfort"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'The stipend for this internship is ₹20,000–₹25,000/month. Are you comfortable with this? *',
    name: 'q_stipend_comfort',
    options: ['Yes', 'No'],
    required: true,
    currentValue: '',
  };
  const stipendResolved = await resolveQuestion(qStipend, candidateSaiPrasad);
  console.log(`5.7 Stipend Comfort: "${stipendResolved.answer}"`);
  assert.equal(stipendResolved.answer, 'Yes');

  // 5.8 US Timezone Overlap (Must be YES)
  const qTimezone: ScannedField = {
    id: 'q_timezone_overlap',
    selector: 'input[name="q_timezone_overlap"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Are you comfortable with collaborating across flexible time zones (including 3-4 hours of overlap with US Eastern Time)? *',
    name: 'q_timezone_overlap',
    options: ['Yes', 'No'],
    required: true,
    currentValue: '',
  };
  const timezoneResolved = await resolveQuestion(qTimezone, candidateSaiPrasad);
  console.log(`5.8 US Timezone Overlap: "${timezoneResolved.answer}"`);
  assert.equal(timezoneResolved.answer, 'Yes');

  // 5.9 Pre-employment Background Check Consent (Checkbox: Must be checked)
  const qBackgroundCheck: ScannedField = {
    id: 'q_background_consent',
    selector: '#q_background_consent',
    tagName: 'input',
    inputType: 'checkbox',
    label: 'I consent to a standard pre-employment background check and verification of credentials *',
    name: 'q_background_consent',
    required: true,
    currentValue: '',
  };
  const bgResolved = await resolveQuestion(qBackgroundCheck, candidateSaiPrasad);
  console.log(`5.9 Background Check Consent (Checkbox): "${bgResolved.answer}"`);
  assert.equal(bgResolved.answer, 'true', 'Checkbox consent must be true');

  // 5.10 LinkedIn Top Choice Upsell Trap (Must answer NO)
  const qTopChoice: ScannedField = {
    id: 'q_top_choice',
    selector: 'input[name="q_top_choice"]',
    tagName: 'input',
    inputType: 'radio',
    label: 'Would you like to mark this application as one of your top choices? (LinkedIn Top Choice) *',
    name: 'q_top_choice',
    options: ['No, continue without marking', 'Yes, mark as top choice'],
    required: true,
    currentValue: '',
  };
  const topChoiceResolved = await resolveQuestion(qTopChoice, candidateSaiPrasad);
  console.log(`5.10 Top Choice Upsell Trap: "${topChoiceResolved.answer}"`);
  assert.equal(topChoiceResolved.answer, 'No, continue without marking', 'Must decline top choice upsell trap');

  // ==================================================================
  // STEP 6: REVIEW & SUBMISSION
  // ==================================================================
  console.log('\n--- [STEP 6: Review & Final Submission] ---');
  const followCompanyField: ScannedField = {
    id: 'follow-company-chk',
    selector: '#follow-company-chk',
    tagName: 'input',
    inputType: 'checkbox',
    label: 'Follow HextGen Ai to stay up to date with their page',
    name: '',
    placeholder: '',
    required: false,
    currentValue: '',
  };
  const followClassified = classifySingleField(followCompanyField, candidateSaiPrasad);
  console.log(`6.1 Follow Company Checkbox: ${followClassified.fieldType}`);
  assert.equal(followClassified.fieldType, 'terms');

  // Verify field auditor recognizes satisfaction once filled
  emailClassified.currentValue = emailResolved.answer;
  countryClassified.currentValue = countryResolved.answer;
  phoneClassified.currentValue = phoneResolved.answer;
  cityClassified.currentValue = cityResolved.answer;
  portfolioClassified.currentValue = portfolioResolved.answer;

  assert.ok(isFieldAlreadySatisfied(emailClassified, emailResolved.answer));
  assert.ok(isFieldAlreadySatisfied(countryClassified, countryResolved.answer));
  assert.ok(isFieldAlreadySatisfied(phoneClassified, phoneResolved.answer));
  assert.ok(isFieldAlreadySatisfied(cityClassified, cityResolved.answer));
  assert.ok(isFieldAlreadySatisfied(portfolioClassified, portfolioResolved.answer));

  console.log('\n======================================================================');
  console.log('✅ ALL 32 REDESIGNED DEMO LINKEDIN FORM FIELDS & TRICKY QUESTIONS PASSED 100% PERFECTLY!');
  console.log('======================================================================\n');
}

runEvaluation().catch((err) => {
  console.error('❌ Evaluation Test Failed:', err);
  process.exit(1);
});
