Judge the semantic items of the gate of request {{target}}, independently of the producer, and write `.fx/verdict.yaml`; change no other file. Judge each item only on the text of the request and the texts of its stories below; read no other file.

The file is a YAML mapping with `format: 1` and `items`, a list with one entry per item below, each with:

- `id`: the item
- `verdict`: `pass` or `refuse`
- `reason`: a non-empty text, required when the verdict is `refuse`

## Items to judge

{{items}}
## Request ({{request-path}})

{{request-text}}

## Rules{{rules}}

## Stories
{{stories}}
## Checklist

```yaml
{{checklist}}
```
