Review the work of story {{target}}. Write at most 8 proven findings in `.fx/review.yaml`; change no other file.

## Story ({{story-path}})

{{story-text}}

## Rules{{rules}}{{facts}}

## Changed files

{{files}}

## Diff of the story branch

```diff
{{diff}}
```{{#missing}}

The diff is too long to be whole. These files are not in it: read each one in the worktree, and the lines that the story removed from it in `.fx/story.diff`, which holds the whole diff. The kernel checks this reading in the log of your run: open each file with Read, or with one command that names no other file, or show its part of `.fx/story.diff` from its `diff --git` line on. Without it, your review is refused.

{{missing}}{{/missing}}{{#problems}}

## The previous review file was refused

{{problems}}{{/problems}}
