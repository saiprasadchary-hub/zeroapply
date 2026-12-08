/** Positive confirmation only; a dismiss button or profile upsell is not a receipt. */
export const SUBMISSION_EVIDENCE_SCRIPT = `(() => {
  const url = (window.location.href || '').toLowerCase();
  const successUrlKeywords = [
    '/thank-you',
    '/thankyou',
    '/confirmation',
    '/submitted',
    '/success',
    '/applied',
    '/application-received',
    '/complete',
    'formresponse'
  ];
  for (const kw of successUrlKeywords) {
    if (url.includes(kw)) return true;
  }

  const roots = [document];
  const visible = el => el && el.getClientRects && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const confirmed = text => /your application (?:was|has been) sent|application (?:was |has been )?sent|application (?:has been |was )?submitted|thank you for (?:applying|your application|submitting)|thanks for (?:applying|your application|submitting)|application (?:was |has been )?received|received your application|we(?:'ve| have) received your (?:application|response)|your response has been recorded|response has been recorded|submission successful|form submitted|application complete|congratulations|you applied (?:to this job|on|today|\d)/i.test(text || '');

  for (let i = 0; i < roots.length; i++) {
    const root = roots[i];
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);

    // Check for applied buttons or applied status badges in job detail view
    const appliedButtons = root.querySelectorAll('button.jobs-apply-button, .jobs-s-apply button, [data-view-name="job-apply-button"] button, button[data-control-name="jobdetails_topcard_inapply"], .artdeco-inline-feedback--success, .jobs-s-apply--applied, [data-test-applied-indicator]');
    for (const btn of appliedButtons) {
      if (visible(btn)) {
        const txt = (btn.innerText || btn.textContent || btn.getAttribute('aria-label') || '').trim().toLowerCase();
        if (/^applied\b|already applied|you applied/i.test(txt)) return true;
      }
    }

    for (const dialog of root.querySelectorAll('dialog[open], [role="dialog"], .artdeco-modal, .success-view, #step-success.active, .application-confirmation, [data-automation-id="congratulations"]')) {
      if (visible(dialog) && (confirmed(dialog.innerText || dialog.textContent) || (typeof dialog.matches === 'function' && dialog.matches('.success-view, #step-success.active, [data-automation-id="congratulations"], .application-confirmation')))) return true;
    }
    // Some application receipts are pages rather than dialogs. Ignore background search cards.
    for (const heading of root.querySelectorAll('h1, h2, h3, [role="status"], [role="alert"]')) {
      if (!heading.closest('[componentkey^="job-card"], .job-card, li.jobs-search-results__list-item') && visible(heading) && confirmed(heading.innerText || heading.textContent)) return true;
    }
  }
  return false;
})()`;
