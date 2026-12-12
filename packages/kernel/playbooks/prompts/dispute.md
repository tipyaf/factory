The developer disputed a test of story {{target}}: rule on dispute {{n}}.
Write `.fx/ruling.yaml` with `format: 1`, `verdict` (`accepted` or `rejected`) and `reason`.
- `accepted`: the test is wrong; fix it. You may only change files under {{test-dir}}/ and the fixed test must still fail for the right reason.
- `rejected`: the test matches its criterion; change no file.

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
