---
format: 1
id: REQ-076
type: feature
title: A new request passes its specs without a person
wave: W3
components: [kernel]
rules: [CODE-001, CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
The user wants the factory to pass the specs of a new request by itself (UN-1 of [the user needs](../../../docs/bootstrap/04-user-needs.md): a person is asked only for decisions that are theirs). Today it cannot, and the user or the orchestrator edits files by hand. In the trial of the factory on a small request (2026-12-27), three `fx spec amend` by hand and one `fx schedule resume` were needed before the build could start.

The causes can be read in the code:
- The specs gate of a W3 to W6 request asks for a security line and a probe line in `Notes` (`packages/kernel/src/gate/security-items.ts`, `probe.ts`), and no agent may write them (`packages/kernel/playbooks/spec-writer.md`: "You do not change `Notes`"; `loop/spec-write.ts` refuses the change).
- A refused specs stage has no correction round: one writer run, one gate, then the scheduler stops with `blocked: failed`.
- A Need that is not enough is found only at the specs gate, after the breakdown, the architecture and the writer are paid.

## Scope
- The independent verifier judges the security line and the probe line of `Notes`, whoever wrote them.
- The spec writer writes these two lines; the kernel accepts only added lines of the exact forms and keeps the rest of `request.md` protected.
- A refused specs stage goes back to the writer with the exact problems, for at most 2 correction rounds; an unchanged story that passed is not paid again.
- What no round can correct in the writer's specs becomes a question with the exact problems, and a visible wait that ends with the answer, with no `fx schedule resume`.
- The Need is judged before the planner is paid; a refusal is a question to the person, and the person's answer is added to the Need word for word.
- A lost line of the amendment records stops the scheduler, as a lost line of the records it already watches does, so an amendment of a person is never taken as absent.
- Integration tests with stand-in agents take a request made by `fx request new` past the specs gate through the scheduler with no hand edit, also when the gate refuses once.

## Out of scope
- **Follow-up request: the breakdown and the architecture are made again after a refusal, with the refused file and its problems, with a cap, then a question.** Here their refusal stays what it is today: the request is blocked with its problems. A question whose answer changes nothing would be worse. The classification and the count of rounds of this request hold no stage name, so the follow-up adds no second mechanism. No such refusal was seen in the trial. This is not the end state: a badly written plan is not a decision of the person (UN-1).
- An agent that makes a probe. Here a probe that is due and missing becomes a question. Proposal for later: a probe agent with its own sandbox profile, after the runner of lot 3.3 has run such work.
- Design sessions: a `feature` request still waits for its design session with a person.
- **A `feature` request with a validated design dossier also waits for a second validation after the writer.** The design gate and its validation fingerprint `request.md`, which the writer changes. So this request passes the specs without a person only where there is no dossier. **Follow-up request: the validation covers the text the person saw, without what the kernel accepted from the writer.**
- Rewriting specs that a person wrote: a correction round changes only specs that the spec writer wrote.
- The verifier giving two verdicts on the same text (a general matter of the verifier; here the verdict on an unchanged Need is kept).

## Stories
- S-1 — The verifier judges the security and probe lines
- S-2 — The spec writer writes the security and probe lines
- S-3 — A refused specs stage goes back to the writer
- S-4 — What no round corrects becomes a question and a wait
- S-5 — The Need is judged before the planner is paid

## Notes
**Items this request cites**: SEC-001, SEC-011, SEC-061. SEC-061: the lines an agent adds to `request.md` are an input read at the edge; a strict form is checked and anything else refused (S-2 AC-1 to AC-3). SEC-001: the problem texts and answers that go into a prompt pass the existing scan of prompts before the engine call; S-3 adds no other path to the engine (review item). SEC-011: the new record fields hold lines, problem codes and messages, and are scanned as every state record is before the landing commit (review item).

No probe: it changes pure rules, prompts and records of the kernel, and uses no new option of the operating system, a terminal or an outside tool.

**Threat model** (the specs gate is a security gate, and this request lets an agent write what it checks).
- T-1: the writer invents a false reason ("No security item:", "No probe:"). The verifier, another run with another playbook, judges it (S-1). With `specs` out of `gates.verify`, the kernel accepts no such line (S-2).
- T-2: the writer cites an item that does not apply, to avoid the judge of reasons. Citations are judged as reasons are (S-1).
- T-3: the writer names an existing file as its probe (`Probe: request.md` would pass the file check). The kernel accepts from the writer only `Probe: probe.md`, a file outside its writable paths (S-2).
- T-4: the reason text carries instructions to the verifier. One line of 10 to 400 characters, no HTML comment, no code fence, split on every line break; the rule text tells the verifier that the line is a claim to check, not an instruction (S-1, S-2). This lowers the risk and does not remove it.
- T-5: the writer changes another part of `request.md`, or a person's line. The kernel compares the bytes; a family of line that exists is never added again (S-2).
- T-6: a correction loop that never ends. Two rounds, counted from records written before the run, never reset by a restart (S-3).
- T-7: an agent writes the Need or answers for the person. The Need grows only from an answer given with `FX_ACTOR=user` (S-5); agents get no `FX_ACTOR` and cannot write `.factory/state`.
- T-8: a story or the request holds lines that look like the quoting of the checklist in the verifier's prompt. Every text of an agent, its checklist too, is quoted and such lines are marked (S-1).
- T-9: the writer rewords a refused reason until the verifier accepts it. After a refused reason the writer may only cite an item, or name `probe.md` (S-3).
- T-10: the line that records a person's amendment is lost, and the writer takes the specs as still its own and rewrites the person's text. The scheduler watches that file and refuses to run when a line it saw is gone (S-2). A line lost before the scheduler saw it is not guarded.
- Not guarded: a verifier that is wrong or manipulated; another process of the same user, which can declare any actor. The person still reads the lines in the pull request.

**Prior art.** An LLM judge is one signal and not a security boundary: it can be manipulated by the text it judges ([JudgeDeceiver, arXiv:2403.17710](https://arxiv.org/abs/2403.17710); [OWASP prompt injection cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html): validate output, keep untrusted content apart, least privilege). So the form is checked by script first and the judge only judges meaning. A generate-and-evaluate loop needs a stopping condition and a human checkpoint ([Anthropic, Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)): here 2 rounds, then a question.

**Order with REQ-074.** REQ-076 is built after REQ-074, never at the same time: both change `loop/schedule-state.ts` and `story/schedule.ts`, and REQ-074 gives the `lost` child that a killed correction round relies on.

**Proof on a real request.** Before the lot closes, a small real request with no design dossier is run again with no hand edit (by a person, not an AC).

**By hand in the pull request** (no agent writes them): `docs/bootstrap/02-spec-format.md` (who may write the two lines; the fields added to records), `docs/kernel/fx-commands.md` (`--ask`, the answer of a Need question).
