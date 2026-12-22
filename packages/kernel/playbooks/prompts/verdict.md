Judge the semantic items of the gate of story {{target}}, independently of the producer, and write `.fx/verdict.yaml`; change no other file.

The file is a YAML mapping with `format: 1` and `items`, a list with one entry per item below, each with:

- `id`: the item
- `verdict`: `pass` or `refuse`
- `reason`: a non-empty text, required when the verdict is `refuse`

## Items to judge

{{items}}
{{rule}}{{sections-rule}}## Story ({{story-path}})

{{story-text}}

{{cited}}## Rules{{rules}}

## Checklist

```yaml
{{checklist}}
```
