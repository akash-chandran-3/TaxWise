// Runs the SQL files in this folder against MySQL: `npm run db:init`
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { connectionOptions } = require('../src/dbConfig');

// CREATE TABLE IF NOT EXISTS won't change a table that already exists, so columns
// added after the first deploy are listed here too. New databases get them from
// schema.sql, and for those this list does nothing.
const ADDED_COLUMNS = [
  ['income_profiles', 'is_government_employer', 'BOOLEAN NOT NULL DEFAULT FALSE'],
  ['tax_rules', 'cap_home_loan', 'DECIMAL(14,2) NULL'],
  ['tax_rules', 'employer_nps_pct', 'DECIMAL(5,2) NULL'],
  ['tax_rules', 'employer_nps_gov_pct', 'DECIMAL(5,2) NULL'],
];

async function runSqlFile(conn, file) {
  const sql = fs.readFileSync(path.join(__dirname, file), 'utf8');
  await conn.query(sql);
  console.log(`Ran ${file}`);
}

async function addMissingColumns(conn) {
  for (const [table, column, definition] of ADDED_COLUMNS) {
    const [rows] = await conn.execute(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'taxwise' AND table_name = ? AND column_name = ?`,
      [table, column]
    );
    if (rows.length === 0) {
      await conn.query(`ALTER TABLE taxwise.${table} ADD COLUMN ${column} ${definition}`);
      console.log(`Added ${table}.${column}`);
    }
  }
}

async function main() {
  // No `database` option here: schema.sql creates the database itself.
  const conn = await mysql.createConnection({
    ...connectionOptions(),
    multipleStatements: true, // allow a whole .sql file in one query
  });
  console.log(`Connected to ${process.env.DB_HOST}`);

  // Order matters: tables, then any new columns, then the rules that fill them.
  await runSqlFile(conn, 'schema.sql');
  await addMissingColumns(conn);
  await runSqlFile(conn, 'seed_tax_rules.sql');

  await conn.end();
}

main().catch((err) => {
  console.error('Database init failed:', err.message);
  process.exit(1);
});
