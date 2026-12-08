# Marketing Analytics & Ad Tags Guide (`v99`)

All public marketing pages load `js/marketing-tracking.js` as a single shared analytics and consent module.  
The school ERP application (`index.html`, `*.ctrlshifts.in` tenant subdomains), `parents.html`, and `super-admin.html` **never** load any analytics or ad scripts.

---

## 1. Enabling Meta Pixel & Google Ads Tags

Open `js/marketing-tracking.js` and edit `MARKETING_TRACKING_CONFIG` at the top of the file:

```js
const MARKETING_TRACKING_CONFIG = {
  GA4_ID: 'G-E76LHV2WTZ',
  META_PIXEL_ID: '123456789012345',      // Paste your Meta Pixel ID here
  GOOGLE_ADS_ID: 'AW-1234567890',        // Paste your Google Ads tag ID here
  GOOGLE_ADS_LABELS: {
    demo_form_submit: 'AbCdEf12345',     // Label for "Book Free Demo" conversion action
    services_quote_submit: 'GhIjKl67890',// Label for "Services Quote" conversion action
    register_start: 'MnOpQr11223',       // Label for "Register Start" conversion action
    register_complete: 'StUvWx44556'     // Label for "Register Complete" conversion action
  }
};
```

Leave any ID or label as `''` (empty string) to keep that tag disabled — when empty, no Meta Pixel or Google Ads script/beacon is loaded even if the visitor grants consent.

After editing:
1. Run `node validate.js`
2. Run `node test/test_v99_tracking.js`
3. Deploy via `npm run deploy`

---

## 2. Events Tracked (Strict Zero-PII)

None of the events below send names, phone numbers, email addresses, school names, or free-form messages. Only the listed parameters are permitted.

| Event Name | When Fired | Safe Parameters | Meta Pixel Mapping (when enabled) |
| --- | --- | --- | --- |
| `demo_form_submit` | Landing demo form Firestore write succeeds | `source_page`, `has_ref` | `Lead` |
| `services_quote_submit` | `/services` quote form Firestore write succeeds | `service_type`, `budget_range` | `Lead` |
| `register_start` | `/register` `/api/registration-start` returns HTTP 200 | `plan_requested`, `has_ref` | `StartTrial` |
| `register_complete` | `/register` `/api/registration-provision` returns HTTP 200 | `plan_requested`, `has_ref` | `Lead` |
| `partner_ref_landing` | Marketing page opened with valid `?ref=` code | `ref_code` | — |
| `click_whatsapp` | Visitor clicks any WhatsApp (`wa.me`) CTA | `source_page` | — |
| `click_call` | Visitor clicks any Phone (`tel:`) link | `source_page` | — |
| `click_email` | Visitor clicks any Email (`mailto:`) link | `source_page` | — |
| `cta_click` | Visitor clicks primary CTAs (`Book demo`, `Get a quote`, `Explore services`, etc.) | `cta`, `source_page` | — |

---

## 3. Marking Events as Conversions (Key Events) in GA4

1. Open [Google Analytics](https://analytics.google.com/) → select property **`G-E76LHV2WTZ`**.
2. Go to **Admin** (bottom-left gear) → **Data display** → **Events**.
3. Wait up to 24 hours after initial traffic (or use **DebugView** for immediate testing), then toggle **Mark as key event** for:
   - `demo_form_submit`
   - `services_quote_submit`
   - `register_start`
   - `register_complete`
4. Optional secondary micro-conversions: `click_whatsapp`, `click_call`, `partner_ref_landing`.

---

## 4. Google Consent Mode v2 Behavior

- Before a visitor makes a choice on the bottom banner, Google Consent Mode v2 initializes all 4 signals (`analytics_storage`, `ad_storage`, `ad_user_data`, `ad_personalization`) to `'denied'`.
- Clicking **Accept** updates all 4 signals to `'granted'`, saves the choice in `localStorage`, and loads Meta Pixel / Google Ads (if configured).
- Clicking **Only necessary** keeps all 4 signals `'denied'` and hides the banner without loading Meta/Ads scripts.
- Visitors can revisit their choice anytime via **"Cookie settings"** in the footer of every marketing page.
