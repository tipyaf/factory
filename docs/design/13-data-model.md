# 13 — Data model

Knowledge artifacts live in git; operational state lives in the database (ADR-0009). Database rows reference git artifacts by `(repository, path, commit, fingerprint)`. Every row carries `company_id` (ADR-0036).

## Organization and access
- **Company** (id, name, settings)
- **User** (id, company_id, name, email, chat_language, display_language, auth identities)
- **RoleAssignment** (user_id, project_id or company scope, role)
- **Project** (id, company_id, confidentiality, config_ref)
- **Repository** (id, project_id, url, main_branch) — many per project (ADR-0035)
- **Component** (id, project_id, repository_id, path, stack_profile_ref)

## Knowledge and rules
- **KnowledgeDocument** (id, level, scope_id, confidentiality, artifact_ref, version, chunks indexed)
- **Rule** (id, level, scope_id, kind mandatory|default, owner, scope filters, check command?, version) — content in git
- **RuleException** (rule_id, request_id or project_id, approved_by, expires_at, reason)

## Work
- **Request** (id, project_id, family change|consultation, type, title, status, rank, stage, sprint_id?, parent_request_id?, linked_request_ids, design_dossier_ref, pinned_rules_version)
- **WorkItem** (id, request_id, kind epic|user_story|story, parent_id, component_id, status, stage, predicted_files, dependencies[]) — stories are the executable unit
- **AcceptanceCriterion** (id, story_id, spec_ref, source: need|mockup_state|rule)
- **Mockup** (id, request_id, screen, state) → **MockupVersion** (artifact_ref, validated_at?) → **Annotation** (author, anchor, text, resolved)
- **Question** (id, request_id, work_item_id?, blocking, touches[], text, recommended_answer, rule_ids, status, answer, answered_by, reminders)
- **Decision** (id, request_id, made_by user|factory, text, rule_ids, contestable_until, contested?)
- **Defect** (id, work_item_id, kind contradiction|missing|stuck|test_defect|infra, details, resolved_by)
- **Dispute** (id, story_id, test_ref, evidence, ruling, ruled_by)
- **Sprint** (id, project_id, goal, scope, starts_at?, ends_at?, status, report_ref)

## Execution and gates
- **Run** (id, work_item_id or request_id, stage, agent, attempt, model, provider, tier, fallback, config_version, playbook_version, status, started_at, ended_at)
- **RunMetrics** (run_id, tokens_input, tokens_cache_write, tokens_cache_read, tokens_output, weighted_cost, context_start_size, injected_rules_size, files_read, files_reread_unchanged, iterations, time_model, time_tests, time_scripts, time_git, time_read, time_human_wait)
- **GateResult** (id, subject, from_stage, to_stage, checklist_ref, script_exit, verifier_verdict, fingerprints[], valid)
- **Artifact** (id, kind, repository, path, commit, fingerprint, produced_by_run)
- **PullRequest** (id, request_id, url, ci_status, merged_at)
- **Deployment** (id, request_id, environment, status, smoke_result, rolled_back)

## Measurement and improvement
- **Alert** (id, cause, scope, figures, proposals[], status, digest_id?)
- **ImprovementProposal** (id, alert_id?, lever, change, expected_effect, status, trial_share, before, after, decision)
- **ConfigVersion** (id, scope, artifact_ref, created_by, applied_at)

## Notifications
- **Notification** (id, user_id, kind, subject, urgency, read_at) — the inbox is a view over open Questions, Decisions contestable by the user, validations and Notifications.

## Traceability chain
Deployment → PullRequest → Request → WorkItem (story) → AcceptanceCriterion → tests (artifact refs) and spec (artifact ref) → MockupVersion / Decision / Rule → Request text. Every link is a foreign key or an artifact reference, so the chain is a query, not a search.
