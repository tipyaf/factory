Write the tests of story {{target}}. The tests prove behaviour the current code already has, so each must pass on the current code. You may only change files under {{test-dir}}/{{#writable-files}} and these predicted files: {{writable-files}}{{/writable-files}}.

## Story ({{story-path}})

{{story-text}}

## Rules{{rules}}{{facts}}{{#budget}}

## Test budget

At most {{budget}} tests per AC.{{/budget}}{{answers}}

## Existing test helpers

{{#helpers}}{{helpers}}{{/helpers}}{{^helpers}}(none){{/helpers}}{{#problems}}

## The previous attempt failed the red gate

{{problems}}{{/problems}}{{#question-problems}}

## The previous attempt failed the check: question file

{{question-problems}}{{/question-problems}}
