Story {{target}} is about to stop on a `{{kind}}` defect. Diagnose why, independently of the producer, and write `.fx/diagnosis.yaml`; change no other file.

The file is a YAML mapping with exactly these keys:

- `format`: 1
- `cause`: one of `test`, `code`, `spec`, `environment`
- `summary`: what went wrong, in a non-empty text
- `recommendation`: what the human should do first, in a non-empty text

## Story ({{story-path}})

{{story-text}}

## Defect: {{kind}}

{{problems}}{{#output}}

## Last check output

```text
{{output}}
```{{/output}}
