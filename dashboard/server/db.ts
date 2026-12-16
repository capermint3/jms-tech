import 'dotenv/config';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';

const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;

export const pool = new Pool(
  connectionString
    ? {
        connectionString,
        ssl: { rejectUnauthorized: false },
      }
    : {
        user: process.env.PGUSER || 'postgres',
        host: process.env.PGHOST || 'localhost',
        database: process.env.PGDATABASE || 'jms_showroom_db',
        password: process.env.PGPASSWORD || 'postgres',
        port: parseInt(process.env.PGPORT || '5432', 10),
      }
);

export async function initDatabase() {
  try {
    const client = await pool.connect();
    console.log('[PostgreSQL] Connected to jms_showroom_db successfully.');

    // Create admins table
    await client.query(`
      CREATE TABLE IF NOT EXISTS admins (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(50) DEFAULT 'admin',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Create password reset tokens table
    await client.query(`
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        token VARCHAR(32) NOT NULL,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        used BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Check if default admin exists
    const checkAdmin = await client.query('SELECT * FROM admins WHERE LOWER(email) = $1', ['automuskagent@gmail.com']);
    if (checkAdmin.rows.length === 0) {
      const defaultHash = await bcrypt.hash('Admin@123', 10);
      await client.query(
        'INSERT INTO admins (name, email, password_hash, role) VALUES ($1, $2, $3, $4)',
        ['Capermint Administrator', 'automuskagent@gmail.com', defaultHash, 'admin']
      );
      console.log('[PostgreSQL] Default administrator account seeded: automuskagent@gmail.com');
    }

    client.release();
  } catch (error) {
    console.error('[PostgreSQL] Database initialization error:', error);
  }
}
