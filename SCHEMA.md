# Scan result schema (v1, locked 9 Dec 2026)

`GET /api/scan?repo=owner/name` and `node cli.mjs owner/name --json` return the same object. Anything built on it, such as the report UI, can rely on this:

- Fields are only ever added, never renamed, removed or retyped.
- New rule ids can appear at any time. Each finding carries its own `title`, `why` and `fix`, so a UI can render a rule it has never seen.
- New `verdict` or `level` values won't appear without a version bump here.

## Request

| | |
|---|---|
| `repo` | `owner/name`, or a `github.com/owner/name` URL (with or without `https://`, a `.git` suffix, or a `/tree/...` tail). It must be the only query parameter. |

## Success: `200`

```jsonc
{
  "repo": "sindresorhus/slugify",  // string: the normalised owner/name that was scanned
  "verdict": "clear",              // "no" | "unknown" | "mostly" | "clear"
  "files": 13,                     // number: entries in the repo tarball (directories not counted)
  "read": 3,                       // number: source files the rules actually read (.js .mjs .cjs .ts .mts .cts .tsx .jsx .py .rs)
  "unread": null,                  // string | null: the main language we can't read (e.g. "Go") when the scan was mostly blind; see Verdict
  "windowsCI": false,              // boolean: some file in .github/workflows/ mentions "windows"
  "findings": [                    // Finding[]: sorted in rule order (table below); may be empty
    {
      "rule": "noci",              // string: rule id (table below)
      "level": "note",             // "stop" | "bug" | "dev" | "note"
      "title": "Windows isn’t tested",
      "why": "None of the GitHub workflows run on Windows, so new breakage goes unnoticed.",
      "fix": "Add windows-latest to the test matrix.",
      "count": 1,                  // number: every place found, which can exceed where.length
      "where": [                   // Where[]: at most 8 examples
        { "path": ".github/workflows" }
      ]
    }
  ]
}
```

`Where`:

| field | type | notes |
|---|---|---|
| `path` | string | Repo-relative, `/`-separated. At most 400 characters. Control and text-direction characters are replaced with spaces. |
| `line` | number, optional | 1-based. Missing for findings about a path rather than a line: `badname`, `casing`, `symlink`, `longpath`, `noci`. |
| `code` | string, optional | The offending line, trimmed. At most 160 characters, cleaned like `path`. For `casing` it is the other path; for `symlink` it is `points to <target>`. |

A finding is keyed by rule **and** level. The same rule can appear twice: for example, `pyimport` at `stop` for app code and at `dev` for files under `scripts/` or `tools/`.

### Verdict

Checked in this order:

1. `no`: a `badname` finding (git clone fails), whatever else is true.
2. `unknown`: nothing readable, or more files in one unread language than files read. `unread` names that language (it is `null` if no other language was seen either). A blind scan can still end at step 1, so `unread` can be set with `no`.
3. `no`: any `stop` finding.
4. `mostly`: any `bug` finding.
5. `clear`: none of the above. `dev` and `note` findings can still be present.

### Levels

| level | meaning |
|---|---|
| `stop` | It won't install, build or start on Windows. |
| `bug` | It starts, but this feature breaks. |
| `dev` | It only breaks for contributors: npm scripts, and build or release tooling. |
| `note` | Worth knowing; it doesn't break by itself. |

### Rules

| id | default level | what it finds |
|---|---|---|
| `badname` | stop | A file name Windows doesn't allow (`:`, `?`, `aux.c`, a trailing dot or space) |
| `oslock` | stop | package.json `"os"` leaves out `win32`. Skipped for private packages, packages named after the system they are locked to, and nested mac/macos/osx packages |
| `hook` | stop | An npm install hook that cmd.exe can't run |
| `pyimport` | stop | A Unix-only Python module imported by a file that something else imports |
| `rustunix` | stop, or bug when a Node or Python project has the Rust in a subfolder (not Tauri, maturin or setuptools-rust) | `use std::os::unix` or `std::os::fd` without a `cfg` gate |
| `casing` | bug | Two paths that differ only by case |
| `script` | dev | An npm script that cmd.exe can't run (`rm -rf`, `FOO=bar cmd`, `./x.sh`) |
| `spawn` | bug | `spawn('npm' \| 'npx' \| 'yarn' \| 'pnpm')` without `shell: true` |
| `home` | bug | `process.env.HOME` used as a path |
| `nodecall` | bug | `process.getuid()` and the other POSIX-only `process` calls |
| `urlpath` | bug | `new URL(…, import.meta.url).pathname` handed to the file system |
| `pymaybe` | bug | A Unix-only Python module in a file nothing was seen importing |
| `pycall` | bug | `os.fork`, `os.getuid`, `os.setsid` and other POSIX-only `os` calls |
| `pysignal` | bug | `signal.SIGKILL`, `SIGHUP`, `SIGPIPE`, `signal.alarm`, `loop.add_signal_handler` |
| `tmp` | bug | A hard-coded `/tmp/` path |
| `symlink` | note | A symlink (Git writes a text file unless Developer Mode is on) |
| `longpath` | note | A path over 180 characters |
| `noci` | note | Workflows exist but none mentions Windows |

`bug` findings, and the `stop` rules `pyimport` and `rustunix`, become `dev` when the file is build or release tooling.

## Errors

Every error body is `{ "error": "<one sentence for people>" }`. Use the status code to branch, not the text.

| status | when | headers |
|---|---|---|
| `400` | `repo` is missing or isn't a repo name, or other query parameters were sent | |
| `404` | GitHub has no public repo with that name | `cache-control: public, s-maxage=60` |
| `413` | Over 150,000 files | same |
| `429` | Over 10 uncached scans a minute from one client, or the instance is tracking over 5,000 clients (both per server instance) | `retry-after: <seconds>`, `cache-control: no-store` |
| `502` | GitHub didn't answer | `cache-control: public, s-maxage=60` |
| `503` | 8 scans already running on this instance | `retry-after: 30`, `cache-control: no-store` |
| `504` | The scan took more than 45 seconds | `cache-control: public, s-maxage=60` |
| `500` | Anything else | same |

A `200` is cached for 5 minutes in the browser and 6 hours at the edge (`stale-while-revalidate` 1 day), so a fresh push can take that long to show up.
