# SOC 2 (business customers that ask for audits)

This is a checklist for engineers, not legal advice.

- [ ] Every change goes through a reviewed pull request, and the review is recorded.
- [ ] Production access is limited to named people, needs MFA and is logged.
- [ ] Secrets live in the secret store, are rotated and never appear in code or logs.
- [ ] Deploys run only through the pipeline, with a recorded approval.
- [ ] Logs and alerts cover errors, security events and availability.
- [ ] Backups run on a schedule, and a restore is tested.
- [ ] Dependencies are scanned, and known vulnerabilities are fixed in a set time.
- [ ] Customer data is encrypted in transit and at rest.
- [ ] Incidents have a written response path, and each incident gets a short review.
- [ ] New outside services are reviewed before they get customer data.
