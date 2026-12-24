require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

async function main() {
  const sourcePath = path.resolve(process.env.DATABASE_PATH || './data/shop.db');
  const destinationDir = path.resolve(process.argv[2] || './backups');
  if (!fs.existsSync(sourcePath)) throw new Error(`Database not found: ${sourcePath}`);

  fs.mkdirSync(destinationDir, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(':', '-');
  const destinationPath = path.join(destinationDir, `shop-${stamp}.db`);
  const db = new Database(sourcePath, { readonly: true, fileMustExist: true });
  try {
    await db.backup(destinationPath);
  } finally {
    db.close();
  }
  console.log(`SQLite backup written to ${destinationPath}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
