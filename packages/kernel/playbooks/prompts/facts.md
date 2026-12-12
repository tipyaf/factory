{{#component}}

## Project layout

- Component: {{component}}
- Source folder: {{component}}/src/
- Unit tests: {{component}}/test/unit/
- Integration tests: {{component}}/test/integration/{{/component}}{{#has-runners}}

## Test commands
{{#runners}}
{{runners}}{{/runners}}{{/has-runners}}