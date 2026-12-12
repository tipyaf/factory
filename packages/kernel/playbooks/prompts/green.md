Make the failing tests of story {{target}} pass. You may change files under {{src-dir}}/; the predicted files outside it may also be changed; the tests under {{test-dir}}/ are read-only.

## Story ({{story-path}})

{{story-text}}

## Rules{{rules}}{{facts}}

## Predicted files

{{predicted}}{{#ruling}}

## Ruling on your dispute

Dispute {{ruling-n}} was {{ruling-verdict}}.

{{ruling-reason}}{{/ruling}}{{answers}}{{#findings}}

## Review findings to fix{{findings}}{{/findings}}{{#failures}}

## The previous run failed these checks{{failures}}{{/failures}}{{^failures}}

## Failing story tests

### story tests

```text
{{failing-tests}}
```{{/failures}}
