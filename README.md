# TypeScript 7: duplicate auto-import entry for an export that a module augmentation also declares

Repro for a microsoft/TypeScript issue.

```sh
npm ci
npm run repro
```

`project` augments the module by the non-relative name `"lib"` (a `paths` alias of `./lib.ts`) and gets two auto-import entries for `Options`. `control` is the same project with `declare module "./lib"` and gets one.
