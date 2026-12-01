# Required frontend integration before deployment

The supplied index.html does not currently collect consent. The hardened api/lead.js deliberately rejects a lead unless consent is explicitly true. Add a required, unchecked consent checkbox inside the lead form, with a clear privacy notice, for example:

```html
<label class="flex items-start gap-2 text-xs text-gray-300">
  <input id="leadConsent" type="checkbox" required>
  <span>أوافق على استخدام بياناتي للرد على هذا الطلب وفقًا لسياسة الخصوصية.</span>
</label>
```

In submitLead(), read the checkbox and include `consent: document.getElementById('leadConsent').checked` in the JSON body. Do not pre-check it. Generate a fresh Idempotency-Key for each deliberate submission and reuse that same key only when retrying that submission.

The current inline JavaScript and onclick/onsubmit handlers remain in the original page. Move them to a versioned same-origin JS file and use addEventListener before enforcing a strict Content-Security-Policy. Pin/self-host production CSS/JS assets rather than relying on the Tailwind CDN. Set dir="ltr" on email/phone/URL fields. The source bundle did not include the complete frontend as a separately editable artifact, so this integration is provided as a required, reviewable change rather than pretending index.html was replaced.

Add a trusted scheduled worker for claim_redfrog_outbox. It must load only lead references (not PII), send Telegram notifications with bounded retries, and mark each outbox row sent. Keep TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, SUPABASE_SERVICE_ROLE_KEY and RATE_LIMIT_HMAC_SECRET server-side. Configure x-real-ip only from the hosting platform's trusted proxy; do not trust a client-supplied forwarded header.
