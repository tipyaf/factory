## Rule `fail-before-code` for `ac-verifiable`

Every AC must fail once the stories in its `depends_on` (stories of the same request) have landed and before the story's own code exists. Refuse `ac-verifiable`, naming the AC and why:

- for an AC that can hold before the story's code exists;
- for a story whose `Notes` do not say, under "How each AC fails today", how each AC fails on the current code.

