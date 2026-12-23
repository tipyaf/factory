# The read-only API of the core

The core answers questions about the state of the projects: their requests, stories, agent runs, gates and costs. It reads the database, which is a copy of the state files ([ADR-0062](../decisions/ADR-0062-state-records-committed-with-landing.md)). It changes nothing: every route is a `GET`, and no route starts an import.

The routes are declared in one table, `ROUTES` (`packages/core/src/rules/routes.ts`). A route that is not in this table cannot be served.

## Routes

| Path | Answers with | Query |
|---|---|---|
| `/api/status` | the last import and the commit of each checkout | |
| `/api/projects` | the projects | |
| `/api/projects/:project/requests` | the requests, highest number first | `limit`, `before` |
| `/api/projects/:project/requests/:request` | one request and its cost (build and gates) | |
| `/api/projects/:project/requests/:request/stories` | the stories of a request, by number | |
| `/api/projects/:project/requests/:request/stories/:story` | one story, its steps and its cost | |
| `/api/projects/:project/runs` | the agent runs, newest first | `target`, `limit`, `before` |
| `/api/projects/:project/runs/:record` | one run | |
| `/api/projects/:project/gates` | the gate results, newest first | `target`, `limit`, `before` |
| `/api/projects/:project/gates/:record` | one gate result | |
| `/api/projects/:project/cost` | the costs, in groups | `by`, `target`, `agent`, `since` |

## Inputs

| Input | Accepted | When absent |
|---|---|---|
| `:project` | lower case letters, digits and `-`, 64 characters at most | |
| `:request` | `REQ-` and at least three digits, as `REQ-060` | |
| `:story` | `S-` and a number, as `S-2` | |
| `:record` | the record's number, from 1 | |
| `target` | a request (`REQ-060`, its stories included) or a story (`REQ-060/S-2`) | no filter |
| `limit` | 1 to 200 | 50 |
| `before` | the `next` of the page before | the first page |
| `by` | `request`, `target`, `agent`, `step` or `effort` | `request` |
| `agent` | an agent's name, as `developer` | no filter |
| `since` | an ISO date or date-time, as `2026-12-23` | no filter |

An unknown query name, a name given twice or a value of another form is refused with `INPUT_INVALID`. The answer names the declared input, or `null` for an unknown one. It never repeats what the client sent.

**Pages.** `requests`, `runs` and `gates` answer with `next`. Send it as `before` to get the next page; `null` means there is none.

## Answers

```json
{
  "copy": {
    "state": "current",
    "reasons": [],
    "epoch": "0123456789abcdef0123456789abcdef",
    "last_import_at": "2026-12-23T17:00:00.000Z",
    "checked_at": "2026-12-23T17:05:00.000Z"
  },
  "data": [],
  "next": null
}
```

`next` is there on the three lists with pages only.

`copy` says how far the rows can be trusted, on every answer:

- `current`: the copy matches the state files.
- `stale`: something changed since the last import, for example a state file. `reasons` holds the problem codes.
- `failed`: the check or the last import failed. The data can be old. When the check itself could not be made, `reasons` is `["CHECK_FAILED"]`.

One check serves all the requests that arrive within 5 seconds of its start. So `current` can be up to 5 seconds late: `checked_at` is the time the check started.

**What is left out.** A record can hold free text written by an agent. The API returns a closed list of fields and none of this text, nor the path of a file or a checkout.

- `detail` is `null` for a run or a gate whose record lacks a field the API needs.
- `left_out` counts the records that a story, a request or a cost could not take into account: those that lack a needed field and, for `/cost`, the runs that belong to no request. Its groups do not hold them.
- `on_main` is true when the record is on the project's main branch. A record can be known from a checkout only, before its request is merged.

## Errors

An error is `application/problem+json`:

```json
{ "type": "about:blank", "title": "Not Found", "status": 404, "code": "NOT_FOUND", "error_id": "0123456789abcdef0123456789abcdef" }
```

| Code | Status | Meaning |
|---|---|---|
| `INPUT_INVALID` | 400 | an input is refused (`input` names it), or the URL is over 2048 characters |
| `BODY_REFUSED` | 400 | the request has a body; no route takes one |
| `NOT_FOUND` | 404 | no such route, project, request, story or record, or the caller may not see the project: the answer is the same |
| `METHOD_NOT_ALLOWED` | 405 | another method than `GET` |
| `RATE_LIMITED` | 429 | more than 600 requests in 60 seconds; `Retry-After` gives the wait in seconds |
| `COPY_BUSY` | 503 | an import is changing the copy; ask again after 1 second |
| `INTERNAL` | 500 | a fault of the core |

No error gives its cause. `error_id` is also in the server's log line of the request, with the time, the route's name, the method, the status and the duration. The log holds no path, no query and no header.

## Who may see what

`authorize` (`packages/core/src/rules/routes.ts`) is the only place that decides who may see a project. Until logins exist (W4), the only caller is the owner of the machine, who may see every project.
