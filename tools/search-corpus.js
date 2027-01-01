"use strict";
// Searches the local index and appends the query to data/retrieval/query-log.jsonl.
// Usage: node --experimental-sqlite tools/search-corpus.js "<query>" [--work <id>]... [--k <n>] [--min-score <x>]
const fs = require("node:fs");
const path = require("node:path");
const R = require("./retrieval-lib.js");

const argv = process.argv.slice(2), works = [], query = [], options = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--work") works.push(argv[++i]);
  else if (argv[i] === "--k") options.k = Number(argv[++i]);
  else if (argv[i] === "--min-score") options.minScore = Number(argv[++i]);
  else query.push(argv[i]);
}
if (!query.length) { console.error('usage: node --experimental-sqlite tools/search-corpus.js "<query>" [--work <id>] [--k <n>] [--min-score <x>]'); process.exit(2); }
const file = path.join(R.DATA_DIR, "index.sqlite");
const index = fs.existsSync(file) ? R.loadIndex(file) : R.buildIndex();
const result = R.search(index, query.join(" "), { ...options, ...(works.length ? { works } : {}) });
R.logQuery(result);
console.log(JSON.stringify(result, null, 2));
