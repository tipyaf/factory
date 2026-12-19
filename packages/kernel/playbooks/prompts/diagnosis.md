Story {{target}} is about to stop on a `{{kind}}` defect. Diagnose why, independently of the producer, and write `.fx/diagnosis.yaml`; change no other file.

The file is a YAML mapping with exactly these keys:

- `format`: 1
- `cause`: one of `test`, `code`, `spec`, `environment`
- `summary`: what went wrong, in a non-empty text
- `recommendation`: what the human should do first, in a non-empty text

Before you name a cause, read every failing test of the check output that an agent wrote (any test outside a `test/integration/host/` folder) and check each of its assertions against the acceptance criterion its title names, not only the first one that explains the failure. A test that no code meeting the criterion can pass is cause `test`: the recommendation names its file, line and assertion.

## Story ({{story-path}})

{{story-text}}

## Defect: {{kind}}
{{problems}}{{#output}}

## Last check output

```text
{{output}}
```{{/output}}
