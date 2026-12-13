### UnionPDF

UnionPDF contains several packages for displaying PDF files in browser

| Package           | Description                                 |                                           |
| ----------------- | ------------------------------------------- | ----------------------------------------- |
| @unionpdf/models  | Definition of common data types             | [README.md](./packages/models/README.md)  |
| @unionpdf/engines | PDF engine for parsing PDF files            | [README.md](./packages/engines/README.md) |
| @unionpdf/react   | React components for displaying PDF content | [README.md](./packages/react/README.md)   |

### Dev

1. clone repo

```
git clone https://github.com/jichang/unionpdf.git
```

2. install dependencies

```
npm install
```

3. build

```
npm run build
```

Every package build syntax-checks its generated ESM and CommonJS entry points.
This catches duplicate exports and other syntax errors before publishing without
executing browser-dependent code. To validate existing build output separately:

```
npm run validate
```

Build the packages first; missing bundles cause validation to fail.

3. type checking

```
npm run typecheck
```

4. test

```
npm run test
```

5. browser tests

Install Playwright's browsers before running E2E tests:

```
npx playwright install
npm run e2e
```

For Firefox only:

```
npx playwright install firefox
npm run e2e --workspace=@unionpdf/react -- --project=firefox
npm run e2e --workspace=@unionpdf/webcomponents -- --project=firefox
```

If Playwright reports missing system libraries on Linux, install them with
`npx playwright install-deps firefox`.
