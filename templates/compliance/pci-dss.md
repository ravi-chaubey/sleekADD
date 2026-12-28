# PCI DSS (card payments)

This is a checklist for engineers, not legal advice.

- [ ] Card numbers are entered in the payment provider's hosted field or page, so they never touch our servers.
- [ ] The code never stores the card security code (CVV), the full magnetic stripe or a PIN.
- [ ] If a card number must be shown, only the last four digits are shown.
- [ ] Card data never goes into logs, error reports, analytics, URLs or test fixtures.
- [ ] Payment pages use TLS, and scripts on them are limited and checked for changes.
- [ ] Payment provider keys live in the secret store, never in code, config files or agent sessions.
- [ ] Webhooks from the payment provider are checked with their signature before any action.
- [ ] Access to payment systems needs strong sign-in (MFA) and is logged.
- [ ] Dependencies on payment paths are kept patched, and known vulnerabilities are fixed first.
- [ ] Tests use the provider's test cards only.
