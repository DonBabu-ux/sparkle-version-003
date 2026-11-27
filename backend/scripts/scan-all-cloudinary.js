require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');

async function scanAll() {
  try {
    const [tables] = await pool.query(`
      SELECT TABLE_NAME 
      FROM information_schema.TABLES 
      WHERE TABLE_SCHEMA = DATABASE()
    `);

    console.log(`Scanning ${tables.length} tables for any Cloudinary URLs...\n`);

    const results = [];

    for (const t of tables) {
      const tableName = t.TABLE_NAME;
      if (tableName === 'media_registry') continue; // media_registry tracks original cloudinary_public_id

      const [columns] = await pool.query(`
        SELECT COLUMN_NAME, DATA_TYPE 
        FROM information_schema.COLUMNS 
        WHERE TABLE_SCHEMA = DATABASE() 
          AND TABLE_NAME = ?
          AND DATA_TYPE IN ('varchar', 'text', 'mediumtext', 'longtext')
      `, [tableName]);

      for (const col of columns) {
        const colName = col.COLUMN_NAME;
        try {
          const [match] = await pool.query(`
            SELECT COUNT(*) as cnt 
            FROM \`${tableName}\` 
            WHERE \`${colName}\` LIKE '%res.cloudinary.com%'
          `);
          if (match[0].cnt > 0) {
            results.push({ table: tableName, column: colName, count: match[0].cnt });
            console.log(`FOUND: ${tableName}.${colName} -> ${match[0].cnt} Cloudinary references`);
          }
        } catch (e) {
          // ignore column query errors if any
        }
      }
    }

    console.log('\n--- SUMMARY OF ALL CLOUDINARY REFERENCES IN DATABASE ---');
    console.table(results);
    const totalRemaining = results.reduce((acc, r) => acc + r.count, 0);
    console.log(`Total active references across entire DB: ${totalRemaining}`);
  } catch (err) {
    console.error('Scan error:', err);
  } finally {
    process.exit(0);
  }
}

scanAll();
