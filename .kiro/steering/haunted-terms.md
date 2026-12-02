---
inclusion: always
---
# Haunted Terms

Use the current checkout. The product is the contract reader in `src/`, its K15 engine and procedures in `backend/`, and the judge gateway and startup in `service/`. The English landing is in `landing/`. The service Dockerfile compiles the reader from source. Acceptance checks are in `src/test/`. The current delivery specification is in `.kiro/specs/public-release/`.

Distinguish the three modes in the actual startup and page configuration. On-device reading keeps the contract in the browser. Explicit private save sends the selected documents to the app server and ties the original to the owner's session. Assisted review is optional and separately gated. Keep the on-device route usable when the server or provider is unavailable. The ordinary single-document reader, examples, retained copies and exports remain supported where their mode enables them.

Keep quotes literal, preserve source identity and offsets, and render contract content as untrusted text. Distinguish extracted PDF text from the original PDF. The interface is English-only on every entry: no language selector, no stored or detected language choice, and no Spanish example page. Links to examples are always `.en.html`. Saved records, server messages and session diagnostics must not switch newly rendered interface text to Spanish. Contract text and the Spanish catalog and data stay as source data and are never translated. Keep claims grounded in the supplied sources and disclose uncertainty.

Work on the current assignment. Check the diff and the applicable release tests. Use current source, runtime configuration and observed tests to describe what ships. Earlier assignments, proposals, investigation results and workflow verdicts are historical evidence. Keep credentials, real contracts, session identifiers and the live spending ledger outside Git and model context.
