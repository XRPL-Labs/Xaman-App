# Open Source Licenses (Settings)

Settings > Open Source Licenses shows every open source component in the app with its copyright lines and its
licence text (issue 645). The list is a data file that a script makes. Nobody edits it by hand.

| File | What |
|---|---|
| `src/screens/Settings/OpenSourceLicenses/licenses.json` | The data the screen reads (made by the script) |
| `scripts/oss-licenses.js`, `scripts/oss-licenses/*.js` | The generator and the check |
| `scripts/oss-licenses/state.json` | What the generator found, and marks of its inputs (made by the script) |
| `scripts/oss-licenses/manual.json` | Hand-kept: vendored code, prebuilt binaries, fonts, data, icons, and a text for a component that ships without one |
| `scripts/oss-licenses/texts/` | The licence texts that `manual.json` names; `SOURCES.md` says where each comes from |

## Where the list comes from

| Source | Input | Needs |
|---|---|---|
| npm packages | The packages that Metro puts in the iOS and the Android bundle (read from the source maps), with the licence files in `node_modules` | `node_modules` |
| iOS pods | `ios/Podfile.lock`, the licence files in `ios/Pods` and in the packages of the local pods | `ios/Pods` |
| Android libraries | The release runtime classpath (`classpath.init.gradle`), the POM files, the licence files inside each jar / aar, and the notices inside the Google libraries | Gradle, Android SDK |
| Hand-kept | `manual.json` | nothing |

Build and test tools are not in the list: an npm package is in it only when it is in a bundle, an Android
library only when it is on the release runtime classpath.

Font files have no lock file: the check looks for every font file in `ios/Xaman` and `android/app/src/main`.
Each one must be a font of a component of `manual.json` (`fonts`) or be under `notListed`.

A component under `notListed` in `manual.json` ships and is not shown (not open source: used under its own
terms). The check knows it. The open source notices inside such a library are shown.

## When a dependency changes

The pre-commit hook (`scripts/oss-licenses/hook.sh`) and the unit test `scripts/__tests__/ossLicenses.test.js` run

    node scripts/oss-licenses.js check

It takes half a second and needs only `node_modules`. It fails when:

- the production packages of `package-lock.json`, a patch, the Metro / Babel configuration, `ios/Podfile.lock`,
  a Gradle file in `android/` or a Maven file in `vendor/` changed and the list was not made again (the version
  of the app in `android/app/build.gradle` does not count: a build number bump passes),
- the app code has another import from a package (`lodash/get`; a new file of the app itself does not count),
- a component has no licence text, or a font file is in no entry,
- the committed files are not what the generator gives,
- `manual.json` names something that is gone, or a text file that it names changed.

The message says what to run:

    node scripts/oss-licenses.js generate                 # all sources: needs node_modules, ios/Pods, Gradle
    node scripts/oss-licenses.js generate --only js       # only the npm part (makes two Metro bundles)
    node scripts/oss-licenses.js check --strict           # makes all sources again and compares
    node scripts/oss-licenses.js report                   # numbers and lists for a pull request

The hook step does not check in two cases, and says so: a checkout with no `node_modules` (a linked git worktree
uses the hook of the main checkout), and a branch from before this script. It stops a commit when `licenses.json`
or `state.json` was made again and is not staged. It runs the check with `node` (also on a machine that has
`bun`): the generator runs under Node, and the committed files and the check come from the same program. Node
and Bun give the same result all the same: every folder listing is sorted and the marks have a fixed key order.

Where the check runs: in the hook, and in the unit test when somebody runs the unit tests. The CI workflow runs
the unit tests for `main` and `update/**`, not for a pull request against `release/**`. `check --strict` is not
called from this repository: it is a step of the store build.

Known limits of the fast check:

- It reads the files of the folder, and a commit takes the staged files. A source file with a new import that is
  not staged stops a commit of other files, and `git add -p` of a part of an input can pass.
- A Gradle edit that does not change a dependency (the signing set-up, `gradle.properties`) asks for
  `generate --only android`. Comments, empty lines and the version of the app do not.
- A new import of another file of a package that is imported already (`lodash/get` next to `lodash`) asks for
  `generate --only js`: that file can bring other packages into the bundle. The message names the import that
  is new or gone.
- An import line inside a block comment counts as an import.

`check --strict` is the gate that makes the Metro, pod and Gradle parts again. Who runs it:

- the author of a pull request that changes a dependency, a patch or a Gradle file (the fast check says so),
- the store build, in the clean clone after `npm ci` and `pod install`.

On a failure it prints the file that differs, the first line that differs (committed and generated) and
`Run: node scripts/oss-licenses.js generate`, and exits 1. A library whose jar / aar is not in the Gradle cache,
or a dependency that Gradle did not resolve, is an error and not a shorter list.

When the generator says that a component has no licence text: find the licence file of that version at its
source, put it in `scripts/oss-licenses/texts/upstream/`, name it in `manual.json` with the reason, and add a
line to `texts/SOURCES.md`. Do not write a text from memory. When there is no text at any place, say so in a
note (`texts/notes/`). An npm package gets a text by its name, never by a pattern: a new package must be looked
at.

A merge conflict in `licenses.json` or `state.json`: take either side, then run `generate` and commit the result.
The ids in `licenses.json` come from the content, and its chunk and text lines are sorted by the characters of
the id, so two branches that each add a dependency add other lines there. They do conflict in `state.json`: both
change the marks of the production packages (one mark on a line; a branch that only adds an import changes
another line). After any merge of two dependency changes run `generate`: the merged files are not what the
generator gives for the merged lock file, and the check says so.

## The screen

`OpenSourceLicensesView.tsx` is one virtual list. An entry is one row; each paragraph of an open licence text is
a row of its own, and a very long paragraph is cut into rows of at most 40 lines, so a long text costs no more
than a short one. The data file is read when the screen opens, not when the app starts. The texts are not
translated. A notice inside a library that holds the texts of more than one licence has the licence name
"See the text".
