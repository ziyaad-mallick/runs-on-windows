# Does it run on Windows?

Paste a GitHub repo and see what breaks on Windows, down to the line: https://runs-on-windows.vercel.app

You can also swap the domain in any repo's address: `github.com/ranger/ranger` becomes `runs-on-windows.vercel.app/ranger/ranger`.

## What it checks

It downloads the repo and reads it. It never runs the code.

- File names Windows can't store, and names that differ only by case
- npm install hooks and scripts that cmd.exe can't run
- `"os"` fields that make npm refuse to install
- Python modules and `os` calls that don't exist on Windows
- Rust code that only compiles on Unix
- Node code that starts `npm` without a shell, or relies on `HOME` or `/tmp`
- Whether the GitHub workflows test on Windows at all

It reads JavaScript, TypeScript, Python and Rust. If a repo is mostly something else, it says it can't tell.

## Check pull requests

The GitHub Action fails a pull request only when it adds something new that breaks on Windows. Problems that were already in the repo don't count, and neither does moving them to another line or renaming the file.

```yaml
on: pull_request
jobs:
  windows:
    runs-on: ubuntu-latest
    permissions: { contents: read }
    steps:
      - uses: actions/checkout@v4
      - uses: ziyaad-mallick/runs-on-windows@main
```

It compares your change with the exact commit it will be merged into. It only reads files and never runs your code. It doesn't replace testing on Windows: it catches the known patterns listed above. It skips lines over 1,000 characters. If you change a file it would check that is 600 KB or larger, it warns you that it didn't check it.

## How the rules are tested

`test/facts.test.mjs` makes most of these failures happen on a real Windows machine: it runs the npm script, imports the module and compiles the Rust. If Windows or Node changes and a rule stops being true, that test fails.

## Run it yourself

Needs Node 24. There are no dependencies.

    node cli.mjs ranger/ranger
    node --test

MIT licence. The typeface is [Selawik](https://github.com/microsoft/Selawik), from Microsoft, under the SIL Open Font License.
