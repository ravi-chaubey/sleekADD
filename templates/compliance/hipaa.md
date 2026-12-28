# HIPAA (US health data)

This is a checklist for engineers, not legal advice.

- [ ] Health data (PHI) is encrypted in transit (TLS 1.2 or later) and at rest.
- [ ] Every read and change of PHI writes an audit log entry with who, what and when. The log has no PHI in it.
- [ ] Access to PHI is checked on the server for each request, by role, with the least access the job needs.
- [ ] Each person has their own account. Sessions time out after a period of no use.
- [ ] PHI never goes into application logs, error reports, analytics, URLs or test fixtures.
- [ ] Every outside service that stores or sees PHI is listed, and the team has a business associate agreement (BAA) for it.
- [ ] Backups of PHI are encrypted, and a restore is tested.
- [ ] Deleting or exporting a patient's data follows the documented retention rules.
- [ ] Test and staging environments use made-up data, never real PHI.
- [ ] A security incident or data breach has a written response path with a named owner.
