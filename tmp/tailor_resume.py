from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.lib.colors import HexColor

OUT = "tmp/KSPChary_Google_APM_2027.pdf"
NAVY = HexColor('#1a2e4a')
BLUE = HexColor('#2563eb')
INK = HexColor('#263347')
MUTED = HexColor('#6b7280')
RULE = HexColor('#d6dee8')

doc = SimpleDocTemplate(OUT, pagesize=A4, rightMargin=15*mm, leftMargin=15*mm,
                        topMargin=10*mm, bottomMargin=10*mm,
                        title="Kammari Sai Prasad Chary - Associate Product Manager Resume",
                        author="Kammari Sai Prasad Chary")
styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name='Name', fontName='Helvetica-Bold', fontSize=17, leading=19,
                          alignment=TA_CENTER, textColor=NAVY, spaceAfter=2))
styles.add(ParagraphStyle(name='Contact', fontName='Helvetica', fontSize=7.6, leading=10,
                          alignment=TA_CENTER, textColor=MUTED))
styles.add(ParagraphStyle(name='Section', fontName='Helvetica-Bold', fontSize=8.6, leading=10,
                          textColor=BLUE, spaceBefore=4, spaceAfter=2))
styles.add(ParagraphStyle(name='Body', fontName='Helvetica', fontSize=8.0, leading=10.0,
                          textColor=INK, spaceAfter=1))
styles.add(ParagraphStyle(name='Role', fontName='Helvetica-Bold', fontSize=8.2, leading=10,
                          textColor=NAVY))
styles.add(ParagraphStyle(name='Date', fontName='Helvetica', fontSize=7.8, leading=9.5,
                          textColor=MUTED, alignment=2))
styles.add(ParagraphStyle(name='ResumeBullet', fontName='Helvetica', fontSize=7.6, leading=9.4,
                          leftIndent=9, firstLineIndent=-7, textColor=INK, spaceAfter=1))
styles.add(ParagraphStyle(name='Skill', fontName='Helvetica', fontSize=7.4, leading=9.0,
                          textColor=INK))

story=[]
story += [Paragraph('KAMMARI SAI PRASAD CHARY', styles['Name']),
          Paragraph('Hyderabad, Telangana, India  |  +91 83743 70572  |  kspchary077@gmail.com  |  '
                    '<link href="https://www.linkedin.com/in/sai-prasad-chary-kammari-bb749b2a5/" color="#2563eb">LinkedIn</link>  |  '
                    '<link href="https://github.com/saiprasadchary-hub" color="#2563eb">GitHub</link>  |  '
                    '<link href="https://zero-apply.web.app" color="#2563eb">zero-apply.web.app</link>', styles['Contact']),
          Spacer(1,2)]

def section(title):
    story.append(Paragraph(title.upper(), styles['Section']))
    t=Table([['']], colWidths=[180*mm], rowHeights=[0.45])
    t.setStyle(TableStyle([('LINEBELOW',(0,0),(-1,-1),0.45,RULE)]))
    story.append(t)
    story.append(Spacer(1,1.5))

def entry(title, date, bullets):
    header=Table([[Paragraph(title,styles['Role']),Paragraph(date,styles['Date'])]], colWidths=[140*mm,40*mm])
    header.setStyle(TableStyle([('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),0),('RIGHTPADDING',(0,0),(-1,-1),0),('TOPPADDING',(0,0),(-1,-1),0),('BOTTOMPADDING',(0,0),(-1,-1),1)]))
    story.append(KeepTogether([header]+[Paragraph('•  '+b,styles['ResumeBullet']) for b in bullets]))

section('Education')
entry('B.Tech in Computer Science & Engineering (Data Science) | Malla Reddy Engineering College (MREC)','Expected May 2027',[])
story.append(Paragraph('<b>Relevant coursework:</b> System Design, Machine Learning, Data Structures & Algorithms, DBMS, Statistical Analysis, Data Mining, Operating Systems.',styles['Body']))

section('Product & Entrepreneurial Leadership')
entry('ZeroApply — Autonomous On-Device AI Application Agent | Founder & Product Lead','Aug 2024 – Present',[
    '<b>Product Strategy & Scale:</b> Identified candidate fatigue and 70%+ user drop-off on complex ATS workflows; conceptualized, architected, and shipped an autonomous browser agent that completed <b>300+ end-to-end applications</b> across 10+ ATS platforms with a <b>98.4% verified field-accuracy rate</b>.',
    '<b>AI/ML Architecture:</b> Built an on-device local SLM inference engine (quantized Qwen-2.5 3B via Ollama) with RAG; cut latency to &lt;1.2s and third-party API token costs to <b>$0</b>, eliminating applicant data-leakage.',
    '<b>UX & Interaction Design:</b> Designed an Electron desktop HUD and web portal featuring live telemetry and synthetic human typing curves (anti-bot defense), reducing median application time from 15 mins to <b>&lt;45s (&gt;95% reduction)</b>.',
    '<b>User Research:</b> Piloted closed beta with 20+ university peers, conducting user interviews to build a hierarchical memory bank and disqualification filter armor, deterministically bypassing ATS knock-out questions.'
])
entry('Google, Internshala & Unstop | Campus Ambassador & Technical Community Lead','Jan 2024 – Present',[
    '<b>Technical Presentations:</b> Prepared and delivered 5+ technical workshops and live coding demos to <b>200+ engineering students</b>, evangelizing Google AI developer programs, Gemini tooling, and scalable cloud architectures.',
    '<b>Cross-Functional Leadership:</b> Partnered with college administration, student clubs, and tech platform managers to lead campus technical initiatives, mentoring <b>50+ students</b> on technical hiring roadmaps.',
    '<b>Community Engagement:</b> Surveyed peer cohorts to identify technical learning bottlenecks, boosting workshop engagement by <b>45% quarter-over-quarter</b>.'
])
entry('AimR Edu | Junior Developer Intern – Data & Analytics Systems','Jun 2024 – Aug 2024',[
    '<b>Data Optimization:</b> Refactored 20+ critical production SQL queries with strategic indexing, cutting query execution latency by <b>~35%</b> across client-facing database systems.',
    '<b>Cross-Functional Delivery:</b> Collaborated in Agile sprints to improve data pipeline reliability and deliver clean analytical schemas for enterprise deliverables.'
])

section('Featured Technical Projects')
entry('Dinku AI — Real-Time Browser Sandbox & AI Platform | Creator & Product Engineer','2024',[
    'Architected an AI platform with in-browser code execution sandbox, live preview, and Canvas API visualization engine; deployed on Cloudflare edge infrastructure achieving <b>sub-200ms dynamic responses</b>.'
])
entry('Impulse App — Mobile Productivity & Search Suite | Product Builder & Mobile Engineer','2024',[
    'Shipped an integrated productivity mobile suite reaching <b>500+ active installs</b>; optimized Firebase state management and modular backend workflows to reduce cold-start latency by <b>~40%</b>.'
])

section('Skills & Competencies')
skills=[
    [Paragraph('<b>Product Management</b>  PRDs, User Journey Mapping, Sprint Planning (Agile), Funnel Telemetry, A/B Testing, Unit Economics, Privacy by Design',styles['Skill']),
     Paragraph('<b>AI/ML & Architecture</b>  Agentic State Machines, Local SLM Orchestration (Ollama, Qwen), RAG, Prompt Engineering, Semantic DOM Perception',styles['Skill'])],
    [Paragraph('<b>Programming & Data</b>  Python (Advanced), TypeScript, JavaScript (ES6+), SQL (Query Optimization, Indexing), C, Java, HTML5/CSS3',styles['Skill']),
     Paragraph('<b>Frameworks & Tools</b>  React.js, React Native, Electron, Vite, Node.js, Flask, Pandas, NumPy, Scikit-learn, Git/GitHub, Firebase, Cloudflare',styles['Skill'])]
]
t=Table(skills,colWidths=[90*mm,90*mm],hAlign='LEFT')
t.setStyle(TableStyle([('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),0),('RIGHTPADDING',(0,0),(-1,-1),4),('TOPPADDING',(0,0),(-1,-1),1),('BOTTOMPADDING',(0,0),(-1,-1),1)]))
story.append(t)

section('Certifications & Honors')
story.append(Paragraph('Google AI Essentials (Google/Coursera)  |  Data Analytics Job Simulation (Deloitte)  |  Azure AI Fundamentals (Microsoft)  |  Software Engineering Job Simulation (JPMorgan Chase)',styles['Body']))

if __name__ == '__main__':
    doc.build(story)
    print(OUT)
