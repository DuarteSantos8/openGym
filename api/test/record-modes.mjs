// Preloaded by the two Windows server tests which inspect creation modes.
import fs from 'node:fs';
import path from 'node:path';
import { mock } from 'node:test';
import { observeModes } from './file-modes.mjs';

const record = path.join(process.env.DATA_DIR, '.test-modes.json');
observeModes(mock, modes => {
  fs.writeFileSync(record, JSON.stringify([...modes]));
});
