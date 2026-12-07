# ADR-0031 — Repository rights: minimal machine account

- Status: Accepted
- Date: 2026-12-07

## Decision
- The factory acts through a **dedicated machine account** per installation (GitHub App or the git host's equivalent).
- Rights: create branches, open PRs, read CI, merge **through the repository's protection rules**. **Never a direct push** to the main branch; no admin rights.
- **Onboarding** arrives as **a single PR**: the factory folder (ADR-0018), nothing existing overwritten, validated by a project maintainer.
- The account's tokens are stored by the factory, never exposed to agents.

## Consequences
- Factory actions are attributed to the machine account, not to a person.
- Repository protections remain the last barrier, even if the factory misbehaves.
