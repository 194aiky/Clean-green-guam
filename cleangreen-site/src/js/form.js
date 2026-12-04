/**
 * Lead form (front end only).
 *
 * BACK-END INTEGRATION POINT (for Sedo)
 * ------------------------------------
 * Set `formEndpoint` in site.config.json (or the FORM_ENDPOINT env var at build time).
 * The form sends ONE request:
 *
 *   POST {formEndpoint}
 *   Content-Type: application/json
 *   Accept: application/json
 *
 *   {
 *     "name": "string, required",
 *     "email": "string, required",
 *     "phone": "string, required",
 *     "propertyLocation": "string, required (village or address)",
 *     "projectType": "new-build | septic-replacement | adu | commercial | maintenance | other",
 *     "message": "string, optional",
 *     "consent": true,
 *     "pageUrl": "string",
 *     "submittedAt": "ISO 8601 timestamp (client clock; the server should set its own)"
 *   }
 *
 *   Success: any 2xx. A JSON body is optional.
 *   Failure: any non-2xx. If the body is JSON with an `errors` object of { fieldName: "message" },
 *            those messages are shown next to the matching fields.
 *
 * Spam: the form carries a hidden honeypot field named "website". Bots tend to fill it in.
 * When it is filled, the browser pretends the send succeeded and sends nothing. The server MUST
 * ALSO reject any request where "website" is present and non-empty, and should add its own
 * rate limiting and server-side validation. Client-side checks can be bypassed.
 *
 * Local demo: with no endpoint configured, the form simulates a successful send on localhost
 * so the success state can be reviewed. In production without an endpoint it shows the
 * failure state (so a lead is never silently lost).
 *
 * Do not put secrets in this file: everything here ships to the browser.
 */

const cfg = JSON.parse(document.getElementById('form-config')?.textContent || '{}');
const form = document.getElementById('lead-form');

if (form) {
  const status = document.getElementById('form-status');
  const submit = form.querySelector('[type="submit"]');
  const submitLabel = submit.querySelector('.btn__label');
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const fieldOf = (name) => form.elements[name]?.closest('.field') || form.elements[name]?.closest('.consent');
  const errorEl = (name) => document.getElementById(`err-${name}`);

  function setError(name, message) {
    const input = form.elements[name];
    const wrap = fieldOf(name);
    const err = errorEl(name);
    if (!input || !wrap || !err) return;
    wrap.classList.add('is-invalid');
    err.textContent = message;
    input.setAttribute('aria-invalid', 'true');
  }

  function clearError(name) {
    const input = form.elements[name];
    const wrap = fieldOf(name);
    const err = errorEl(name);
    if (!input || !wrap || !err) return;
    wrap.classList.remove('is-invalid');
    err.textContent = '';
    input.removeAttribute('aria-invalid');
  }

  const rules = {
    name: (v) => (v.trim().length >= 2 ? '' : 'Enter your full name.'),
    email: (v) => (EMAIL.test(v.trim()) ? '' : 'Enter an email address like name@example.com.'),
    phone: (v) => (v.replace(/\D/g, '').length >= 7 ? '' : 'Enter a phone number with at least 7 digits.'),
    propertyLocation: (v) => (v.trim().length >= 3 ? '' : 'Enter the village or street address of the property.'),
    projectType: (v) => (v ? '' : 'Choose the type of project.'),
    message: (v) => (v.length <= 2000 ? '' : 'Keep the message under 2,000 characters.'),
    consent: (_v, el) => (el.checked ? '' : 'Agree to be contacted so we can reply to your request.')
  };

  function validateField(name) {
    const el = form.elements[name];
    const msg = rules[name](el.type === 'checkbox' ? '' : el.value, el);
    if (msg) setError(name, msg);
    else clearError(name);
    return !msg;
  }

  // Validate a field when the person leaves it, then re-check live once it has been flagged.
  Object.keys(rules).forEach((name) => {
    const el = form.elements[name];
    el.addEventListener('blur', () => { if (el.type === 'checkbox' || el.value !== '') validateField(name); });
    const live = () => { if (fieldOf(name)?.classList.contains('is-invalid')) validateField(name); };
    el.addEventListener('input', live);
    el.addEventListener('change', live);
  });

  function show(kind, html, takeFocus = true) {
    status.hidden = false;
    status.className = `form__status form__status--${kind}`;
    status.innerHTML = html;
    if (takeFocus) status.focus();
  }

  function setLoading(on) {
    form.classList.toggle('is-loading', on);
    submit.disabled = on;
    submit.setAttribute('aria-busy', String(on));
    submitLabel.textContent = on ? 'Sending' : 'Send request';
  }

  function payload() {
    const d = new FormData(form);
    return {
      name: String(d.get('name')).trim(),
      email: String(d.get('email')).trim(),
      phone: String(d.get('phone')).trim(),
      propertyLocation: String(d.get('propertyLocation')).trim(),
      projectType: String(d.get('projectType')),
      message: String(d.get('message') || '').trim(),
      consent: form.elements.consent.checked,
      pageUrl: location.href,
      submittedAt: new Date().toISOString()
    };
  }

  async function send(data) {
    if (!cfg.endpoint) {
      if (isLocal) {
        await new Promise((r) => setTimeout(r, 900));
        console.info('[lead form] No endpoint set. Local demo only, nothing was sent.', data);
        return;
      }
      throw Object.assign(new Error('No form endpoint configured'), { code: 'no-endpoint' });
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs || 15000);
    try {
      const res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(data),
        signal: ctrl.signal
      });
      if (!res.ok) {
        let errors;
        try { errors = (await res.json()).errors; } catch { /* body is not JSON */ }
        throw Object.assign(new Error(`HTTP ${res.status}`), { code: 'http', status: res.status, errors });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    status.hidden = true;

    const results = Object.keys(rules).map((n) => [n, validateField(n)]);
    const firstBad = results.find(([, ok]) => !ok);
    if (firstBad) {
      // Announce the summary (role=status) without taking focus, then move focus to the first problem.
      show('err', 'Check the highlighted fields and try again.', false);
      form.elements[firstBad[0]].focus();
      return;
    }

    // Honeypot: real people never see this field. Pretend success and send nothing.
    if (form.elements.website.value.trim() !== '') {
      form.reset();
      show('ok', '<strong>Thank you.</strong> Your request has been received.');
      return;
    }

    setLoading(true);
    try {
      await send(payload());
      form.reset();
      Object.keys(rules).forEach(clearError);
      show('ok', `<strong>Request sent.</strong> We will reply by email or phone. For anything urgent, call <a href="tel:${cfg.officeTel}">${cfg.officePhone}</a>.`);
    } catch (err) {
      if (err.errors && typeof err.errors === 'object') {
        Object.entries(err.errors).forEach(([k, v]) => rules[k] && setError(k, String(v)));
      }
      const timedOut = err.name === 'AbortError';
      const why = timedOut ? 'The request took too long.' : 'We could not send your request.';
      show('err', `<strong>${why}</strong> Your answers are still here. Try again, or call <a href="tel:${cfg.officeTel}">${cfg.officePhone}</a> or email <a href="mailto:${cfg.email}">${cfg.email}</a>.`);
    } finally {
      setLoading(false);
    }
  });
}
