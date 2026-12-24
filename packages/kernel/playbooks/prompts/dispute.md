The developer disputed a test of story {{target}}: rule on dispute {{n}}.
Write `.fx/ruling.yaml` with `format: 1`, `verdict` (`accepted` or `rejected`) and `reason`.
- `accepted`: the test is wrong; fix it. You may only change files under {{test-dir}}/ and the fixed test must still fail for the right reason.
- When the claim says that the fault is in a support file, the named test is right: judge the support file. `accepted` when the evidence is true; fix only that file, without changing what the tests prove.
- `rejected` otherwise: the disputed file, test or support file, is right; change no file.

## The dispute

- Test: {{test}}
- Title: {{title}}
- Criterion: {{criterion}}
- Claim: {{claim}}
- Evidence: {{evidence}}

## Story ({{story-path}})

{{story-text}}

## Rules{{rules}}{{facts}}{{#problems}}

## The previous ruling was refused

{{problems}}{{/problems}}
