---
format: 1
id: CODE-002
kind: default
---
Checks report problems as values, not thrown errors: each problem has a stable upper-case code (for example `FORMAT_UNSUPPORTED`), a message, and the file and line when there is one. Commands exit with 0 when all is well, 1 when a check found problems, 2 on wrong usage or an internal error.
