// Starts the parse worker from TypeScript source (tsx dev, vitest). The build doesn't use this:
// it runs dist/parse-worker.js directly. Node's own type stripping can't map the `.js` import
// suffixes back to `.ts` files, so tsx's loader is registered first.
import { register } from 'tsx/esm/api';

register();
await import('./parse-worker.ts');
