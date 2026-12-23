import fs from 'node:fs/promises';
// The public snapshot contains only confirmed public articles and links.
// The private editorial ledger is intentionally not required for this checkout.
const source = new URL('./ledger.json', import.meta.url);
const data = JSON.parse(await fs.readFile(source, 'utf8'));
await fs.writeFile(new URL('./generated.json', import.meta.url), JSON.stringify(data));
