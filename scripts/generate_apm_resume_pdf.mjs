import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

const chromePath = CHROME_PATHS.find((p) => fs.existsSync(p));

if (!chromePath) {
  console.error('No supported Chrome binary found.');
  process.exit(1);
}

const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Kammari Sai Prasad Chary - Google APM Resume</title>
  <style>
    @page {
      size: A4;
      margin: 10mm 14mm 10mm 14mm;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #1e293b;
      background: #ffffff;
      line-height: 1.34;
      font-size: 8.85pt;
      -webkit-font-smoothing: antialiased;
    }
    .header {
      text-align: center;
      margin-bottom: 5px;
      padding-bottom: 4px;
    }
    .name {
      font-size: 18pt;
      font-weight: 800;
      color: #0f172a;
      letter-spacing: 0.6px;
      margin-bottom: 2px;
      text-transform: uppercase;
    }
    .tagline {
      font-size: 8.8pt;
      font-weight: 600;
      color: #2563eb;
      letter-spacing: 0.3px;
      margin-bottom: 3px;
      text-transform: uppercase;
    }
    .contact {
      font-size: 8.2pt;
      color: #475569;
    }
    .contact a {
      color: #1d4ed8;
      text-decoration: none;
      font-weight: 600;
    }
    .contact a:hover {
      text-decoration: underline;
    }
    .section-title {
      font-size: 9.2pt;
      font-weight: 800;
      color: #1e3a8a;
      text-transform: uppercase;
      letter-spacing: 0.9px;
      border-bottom: 1.2px solid #cbd5e1;
      padding-bottom: 1.5px;
      margin-top: 6px;
      margin-bottom: 4px;
    }
    .entry {
      margin-bottom: 4.5px;
    }
    .entry-header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 1px;
    }
    .role-title {
      font-size: 8.9pt;
      font-weight: 700;
      color: #0f172a;
    }
    .company {
      font-weight: 700;
      color: #1e40af;
    }
    .meta-tag {
      font-weight: 500;
      color: #475569;
      font-size: 8.2pt;
    }
    .date {
      font-size: 8pt;
      color: #64748b;
      font-weight: 600;
      white-space: nowrap;
    }
    ul.bullets {
      list-style-type: disc;
      padding-left: 14px;
      margin-top: 1.5px;
    }
    ul.bullets li {
      font-size: 8.25pt;
      color: #334155;
      margin-bottom: 2px;
      line-height: 1.30;
    }
    ul.bullets li strong {
      color: #0f172a;
      font-weight: 700;
    }
    .live-link {
      font-size: 8pt;
      color: #2563eb;
      text-decoration: none;
      font-weight: 600;
      margin-left: 5px;
    }
    .live-link:hover {
      text-decoration: underline;
    }
    .skills-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 3.5px 14px;
      font-size: 8.15pt;
      margin-top: 2px;
      color: #334155;
    }
    .skill-category strong {
      color: #0f172a;
      font-weight: 700;
    }
    .cert-line {
      font-size: 8.15pt;
      color: #334155;
      line-height: 1.36;
      margin-top: 2px;
    }
    .cert-line strong {
      color: #0f172a;
      font-weight: 600;
    }
  </style>
</head>
<body>

  <div class="header">
    <div class="name">Kammari Sai Prasad Chary</div>
    <div class="tagline">Candidate for Google Associate Product Manager (2027 Cohort) &bull; AI Product Builder</div>
    <div class="contact">
      Hyderabad, Telangana, India &nbsp;|&nbsp; +91 83743 70572 &nbsp;|&nbsp; kspchary077@gmail.com &nbsp;|&nbsp;
      <a href="https://linkedin.com/in/sai-prasad-chary-kammari-bb749b2a5/">LinkedIn</a> &nbsp;|&nbsp;
      <a href="https://github.com/saiprasadchary-hub">GitHub</a> &nbsp;|&nbsp;
      <a href="https://zero-apply.web.app">zero-apply.web.app</a>
    </div>
  </div>

  <div class="section-title">Education</div>
  <div class="entry">
    <div class="entry-header">
      <div class="role-title">B.Tech in Computer Science & Engineering (Data Science) <span class="meta-tag">| Malla Reddy Engineering College (MREC)</span></div>
      <div class="date">Expected May 2027</div>
    </div>
    <div style="font-size: 8.2pt; color: #475569; margin-top: 0.5px;">
      <strong>Relevant Coursework:</strong> System Design, Machine Learning, Data Structures & Algorithms, DBMS, Statistical Analysis, Data Mining, Operating Systems, Computer Networks.
    </div>
  </div>

  <div class="section-title">Product & Entrepreneurial Leadership</div>

  <div class="entry">
    <div class="entry-header">
      <div class="role-title">ZeroApply <span class="meta-tag">— Autonomous On-Device AI Job Application Agent & Platform</span> <a class="live-link" href="https://zero-apply.web.app">[zero-apply.web.app]</a></div>
      <div class="date">Aug 2024 – Present</div>
    </div>
    <div style="font-size: 8.3pt; font-weight: 700; color: #1e40af; margin-bottom: 1.5px;">Founder & Product Lead</div>
    <ul class="bullets">
      <li><strong>Product Discovery & Scale:</strong> Identified candidate fatigue and 70%+ user drop-off on repetitive ATS application workflows; conceptualized, architected, and shipped an autonomous browser agent that completed <strong>300+ end-to-end applications</strong> across 10+ major ATS platforms (Workday, Greenhouse, Lever, Ashby, LinkedIn Easy Apply) with a <strong>98.4% verified field-accuracy rate</strong>.</li>
      <li><strong>AI/ML Systems Architecture:</strong> Engineered an on-device local SLM inference engine (quantized Qwen-2.5 3B via Ollama) paired with RAG for candidate grounding; cut inference latency to <strong>&lt;1.2s</strong> and third-party API token costs to <strong>$0</strong>, eliminating user-data leakage and ensuring 100% privacy compliance.</li>
      <li><strong>UX & Error Recovery:</strong> Designed an Electron desktop HUD and responsive web portal featuring real-time visual telemetry, synthetic human typing physics (anti-bot defense), and checkpoint state recovery, reducing median application completion time from 15 minutes to <strong>&lt;45 seconds (&gt;95% time reduction)</strong>.</li>
      <li><strong>User Research & Testing:</strong> Piloted closed beta with 20+ university peers, conducting user interviews to build a hierarchical memory bank and disqualification filter armor, deterministically bypassing ATS knock-out questions.</li>
    </ul>
  </div>

  <div class="entry">
    <div class="entry-header">
      <div class="role-title">Google, Internshala & Unstop <span class="meta-tag">— Technical Community Lead</span></div>
      <div class="date">Jan 2024 – Present</div>
    </div>
    <div style="font-size: 8.3pt; font-weight: 700; color: #1e40af; margin-bottom: 1.5px;">Campus Ambassador</div>
    <ul class="bullets">
      <li><strong>Technical Presentations & Outreach:</strong> Prepared and delivered 5+ technical workshops and live coding demos to <strong>200+ engineering students</strong>, evangelizing Google AI developer programs, Gemini tooling, and scalable cloud architectures.</li>
      <li><strong>Cross-Functional Leadership:</strong> Partnered with university administration, student clubs, and tech platform managers to lead campus technical initiatives, mentoring <strong>50+ students</strong> on technical hiring roadmaps and resume strategies.</li>
      <li><strong>Community Impact:</strong> Surveyed student cohorts to diagnose technical learning bottlenecks, boosting workshop engagement by <strong>45% quarter-over-quarter</strong>.</li>
    </ul>
  </div>

  <div class="entry">
    <div class="entry-header">
      <div class="role-title">AimR Edu <span class="meta-tag">— Data & Analytics Systems</span></div>
      <div class="date">Jun 2024 – Aug 2024</div>
    </div>
    <div style="font-size: 8.3pt; font-weight: 700; color: #1e40af; margin-bottom: 1.5px;">Junior Developer Intern</div>
    <ul class="bullets">
      <li><strong>Data Optimization & Scalability:</strong> Analyzed production database query execution plans, refactoring 20+ critical SQL queries with strategic indexing to reduce database execution latency by <strong>~35%</strong> on client-facing applications.</li>
      <li><strong>Cross-Functional Delivery:</strong> Collaborated in Agile sprints to improve data pipeline reliability and deliver clean analytical schemas for enterprise client deliverables.</li>
    </ul>
  </div>

  <div class="section-title">Featured Technical Projects</div>

  <div class="entry">
    <div class="entry-header">
      <div class="role-title">Dinku AI <span class="meta-tag">— Real-Time Browser Sandbox & AI Platform</span> <a class="live-link" href="https://dinkuu-ai.web.app">[dinkuu-ai.web.app]</a></div>
      <div class="date">2024</div>
    </div>
    <ul class="bullets">
      <li>Architected an AI platform with an in-browser code execution sandbox, live preview, and Canvas API visualization engine; deployed on Cloudflare edge infrastructure achieving <strong>sub-200ms dynamic responses</strong>.</li>
    </ul>
  </div>

  <div class="entry">
    <div class="entry-header">
      <div class="role-title">Impulse App <span class="meta-tag">— Mobile Productivity & Search Suite</span> <a class="live-link" href="https://impulsesearch.in">[impulsesearch.in]</a></div>
      <div class="date">2024</div>
    </div>
    <ul class="bullets">
      <li>Shipped an integrated productivity mobile suite (Code Runner, Learn Hub, Job Discovery) reaching <strong>500+ active installs</strong>; optimized Firebase state management and modular backend workflows to reduce cold-start latency by <strong>~40%</strong>.</li>
    </ul>
  </div>

  <div class="section-title">Skills & Competencies</div>
  <div class="skills-grid">
    <div class="skill-category"><strong>Product Management:</strong> PRDs, User Journey Mapping, Sprint Planning (Agile), Funnel Telemetry, A/B Testing, Feature Prioritization, Unit Economics, Privacy by Design.</div>
    <div class="skill-category"><strong>AI/ML & Architecture:</strong> Agentic State Machines, Local SLM Orchestration (Ollama, Qwen), RAG, Prompt Engineering, Semantic DOM Perception, System Design, REST APIs.</div>
    <div class="skill-category"><strong>Languages & Databases:</strong> Python (Advanced), TypeScript, JavaScript (ES6+), SQL (Query Optimization, Indexing), C, Java, HTML5/CSS3.</div>
    <div class="skill-category"><strong>Frameworks & Tools:</strong> React.js, React Native, Electron, Vite, Node.js, Flask, Pandas, NumPy, Scikit-learn, Git/GitHub, Firebase, Cloudflare.</div>
  </div>

  <div class="section-title" style="margin-top: 4px;">Certifications & Honors</div>
  <div class="cert-line">
    <strong>Google AI Essentials</strong> (Google/Coursera) &nbsp;|&nbsp; 
    <strong>Data Analytics Job Simulation</strong> (Deloitte) &nbsp;|&nbsp; 
    <strong>Azure AI Fundamentals</strong> (Microsoft) &nbsp;|&nbsp; 
    <strong>Software Engineering Job Simulation</strong> (JPMorgan Chase)
  </div>

</body>
</html>
`;

async function main() {
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const page = await browser.newPage();
  await page.setContent(htmlContent, { waitUntil: 'networkidle' });

  const pdfPath = path.resolve('tmp/KSPChary_Google_APM_2027.pdf');
  await page.pdf({
    path: pdfPath,
    format: 'A4',
    printBackground: true,
    margin: {
      top: '10mm',
      bottom: '10mm',
      left: '14mm',
      right: '14mm',
    },
  });

  console.log('✓ Successfully generated PDF at:', pdfPath);

  // Take a screenshot of the first page to verify visual rendering
  const previewDir = path.resolve('tmp/resume_render_google_apm');
  if (!fs.existsSync(previewDir)) {
    fs.mkdirSync(previewDir, { recursive: true });
  }
  await page.setViewportSize({ width: 794, height: 1123 }); // A4 at 96 DPI
  await page.screenshot({ path: path.join(previewDir, 'page-1.png'), fullPage: false });
  console.log('✓ Successfully saved preview image at:', path.join(previewDir, 'page-1.png'));

  await browser.close();
}

main().catch((err) => {
  console.error('Error generating PDF:', err);
  process.exit(1);
});
