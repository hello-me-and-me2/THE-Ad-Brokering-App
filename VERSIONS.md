# Versions

- **Live site (this branch): drafting only.** Contracts are drafts to help write terms down. They can't be signed and aren't legally binding. The server refuses the e-sign endpoints, never stores a signature or a "signed" status, and the signing screens aren't shown.
- **Archived: with contract signing.** The earlier version (demo e-signatures, e-sign consent, certificate of completion, payment tracking on signed contracts) is saved as commit `752ac4d` (also tagged `archive/with-signing` locally; the remote did not accept the tag push). To look at it: `git checkout 752ac4d`. To bring it back as its own branch: `git switch -c with-signing 752ac4d`.

The signing code paths are still in the codebase behind one switch (`FEATURE_SIGNING=true` on the server), but the live copy and terms are written for drafting only, so don't flip it on without restoring the signing terms from the archive tag and getting legal review.
