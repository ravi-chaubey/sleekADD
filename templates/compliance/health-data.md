# Health data (general rules for health records)

This is a checklist for engineers, not legal advice.

- [ ] The data model marks which fields are health data, so code and reviews can find them.
- [ ] Health data is encrypted in transit and at rest.
- [ ] Only roles that need health data can read it, and the server checks this for each request.
- [ ] Reads and changes of health records are logged for audit, without the health data itself in the log.
- [ ] Consent for each use of health data is recorded and checked before the use.
- [ ] Health data never goes into logs, error reports, analytics or URLs.
- [ ] Records can be exported for the patient and deleted when the rules say so.
- [ ] Test data is made up or fully de-identified.
- [ ] Data shared with another system uses a documented format and only the fields that it needs.
