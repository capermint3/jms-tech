import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { pool, initDatabase } from './db.js';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// Initialize PostgreSQL tables and seeds
initDatabase();

// Health check
app.get(['/api/health', '/health'], async (_req, res) => {
  try {
    const result = await pool.query('SELECT NOW() as db_time');
    res.json({ status: 'ok', database: 'connected', time: result.rows[0]?.db_time });
  } catch (err) {
    res.status(200).json({ status: 'warning', database: 'offline_demo_mode', message: 'Operating in standalone demo mode' });
  }
});

// Admin Login endpoint
app.post(['/api/auth/login', '/auth/login'], async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ success: false, error: 'Email and password are required.' });
  }

  const adminEmail = (process.env.ADMIN_EMAIL || process.env.VITE_ADMIN_EMAIL || 'automuskagent@gmail.com').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || process.env.VITE_ADMIN_PASSWORD || 'Admin@123';
  const trimmedEmail = email.trim().toLowerCase();
  const isMasterDemo = trimmedEmail === adminEmail && password === adminPassword;

  try {
    const result = await pool.query('SELECT * FROM admins WHERE LOWER(email) = $1', [trimmedEmail]);

    if (result.rows.length === 0) {
      if (isMasterDemo) {
        return res.json({
          success: true,
          user: {
            id: '1',
            name: 'Capermint Administrator',
            email: trimmedEmail,
            showroomName: 'Capermint Showroom',
            role: 'owner',
            createdAt: new Date().toISOString(),
            avatarUrl: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent('Capermint Administrator')}`,
          },
        });
      }

      return res.status(401).json({
        success: false,
        error: 'No administrator account found with this email. Please verify your credentials or register.',
      });
    }

    const admin = result.rows[0];
    const isPasswordValid = await bcrypt.compare(password, admin.password_hash);

    if (!isPasswordValid) {
      return res.status(404).json({
        success: false,
        error: 'Incorrect password. Please enter the correct administrator password or use Forgot password.',
      });
    }

    return res.json({
      success: true,
      user: {
        id: String(admin.id),
        name: admin.name,
        email: admin.email,
        showroomName: 'Capermint Showroom',
        role: 'owner',
        createdAt: admin.created_at,
        avatarUrl: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(admin.name)}`,
      },
    });
  } catch (err) {
    console.warn('[JMS Backend] Database query notice:', err);

    // If master demo credentials used, gracefully return demo account even if DB is offline
    if (isMasterDemo) {
      return res.json({
        success: true,
        user: {
          id: '1',
          name: 'Capermint Administrator',
          email: trimmedEmail,
          showroomName: 'Capermint Showroom',
          role: 'owner',
          createdAt: new Date().toISOString(),
          avatarUrl: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent('Capermint Administrator')}`,
        },
      });
    }

    if (trimmedEmail === adminEmail) {
      return res.status(404).json({
        success: false,
        error: 'Incorrect password. Please enter the correct administrator password or use Forgot password.',
      });
    }

    return res.status(404).json({
      success: false,
      error: 'Incorrect email or password. Please verify your credentials and try again.',
    });
  }
});

// Admin Registration endpoint
app.post(['/api/auth/register', '/auth/register'], async (req, res) => {
  const { name, email, password } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ success: false, error: 'All fields are required.' });
  }

  const trimmedEmail = email.trim().toLowerCase();

  try {
    const checkUser = await pool.query('SELECT id FROM admins WHERE LOWER(email) = $1', [trimmedEmail]);

    if (checkUser.rows.length > 0) {
      return res.status(409).json({
        success: false,
        error: 'An administrator with this email is already registered. Please sign in.',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const insertRes = await pool.query(
      'INSERT INTO admins (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, name, email, role, created_at',
      [name.trim(), trimmedEmail, hashedPassword, 'admin']
    );

    const newAdmin = insertRes.rows[0];
    return res.status(201).json({
      success: true,
      user: {
        id: String(newAdmin.id),
        name: newAdmin.name,
        email: newAdmin.email,
        showroomName: 'Capermint Showroom',
        role: 'owner',
        createdAt: newAdmin.created_at,
        avatarUrl: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(newAdmin.name)}`,
      },
    });
  } catch (err) {
    console.error('Registration error:', err);
    return res.status(500).json({ success: false, error: 'Database registration error.' });
  }
});

// SMTP Transporter for Password Reset
function getSmtpTransporter() {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const user = process.env.SMTP_USER || 'capermintt3@gmail.com';
  const pass = process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '';

  if (!pass || pass === 'your_gmail_app_password_here') {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });
}

// Forgot Password - Send 6-digit OTP via SMTP
app.post(['/api/auth/forgot-password', '/auth/forgot-password'], async (req, res) => {
  const { email } = req.body;

  if (!email || typeof email !== 'string') {
    return res.status(400).json({ success: false, error: 'A valid email address is required.' });
  }

  const trimmedEmail = email.trim().toLowerCase();
  const transporter = getSmtpTransporter();
  if (!transporter) {
    return res.status(500).json({
      success: false,
      error: 'SMTP is not configured. Please set SMTP_PASS (Gmail App Password for capermintt3@gmail.com) in dashboard/.env.',
    });
  }

  try {
    const userRes = await pool.query('SELECT id, name, email FROM admins WHERE LOWER(email) = $1', [trimmedEmail]);

    if (userRes.rows.length > 0) {
      const admin = userRes.rows[0];
      const code = crypto.randomInt(100000, 1000000).toString();

      await pool.query('UPDATE password_reset_tokens SET used = TRUE WHERE LOWER(email) = $1 AND used = FALSE', [
        trimmedEmail,
      ]);

      await pool.query(
        `INSERT INTO password_reset_tokens (email, token, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '15 minutes')`,
        [trimmedEmail, code]
      );

      const fromAddress = process.env.SMTP_FROM || 'Capermint Intelligence <capermintt3@gmail.com>';
      await transporter.sendMail({
        from: fromAddress,
        to: admin.email,
        subject: 'Capermint Intelligence — Admin Password Reset Code',
        text: `Hello ${admin.name},\n\nYour password reset verification code is: ${code}\n\nThis code expires in 15 minutes. If you did not request this, please ignore this email.\n\n— Capermint Intelligence`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
            <h2 style="color: #0f172a; margin-top: 0;">Admin Password Reset</h2>
            <p style="color: #475569; font-size: 14px;">Hello ${admin.name},</p>
            <p style="color: #475569; font-size: 14px;">Use the verification code below to reset your Capermint Intelligence administrator password:</p>
            <div style="background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; text-align: center; margin: 20px 0;">
              <span style="font-family: monospace; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #1d4ed8;">${code}</span>
            </div>
            <p style="color: #64748b; font-size: 12px;">This code expires in 15 minutes. If you did not request a password reset, you can safely ignore this email.</p>
          </div>
        `,
      });
    }

    return res.json({
      success: true,
      message: 'If an admin account exists for that email, a 6-digit verification code has been sent.',
    });
  } catch (err) {
    console.error('[SMTP] Forgot password error:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to send reset email. Please verify SMTP credentials in dashboard/.env.',
    });
  }
});

// Reset Password - Verify 6-digit code and update password
app.post(['/api/auth/reset-password', '/auth/reset-password'], async (req, res) => {
  const { email, code, newPassword } = req.body;

  if (!email || !code || !newPassword) {
    return res.status(400).json({ success: false, error: 'Email, verification code, and new password are required.' });
  }

  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ success: false, error: 'New password must be at least 8 characters long.' });
  }

  const trimmedEmail = String(email).trim().toLowerCase();
  const trimmedCode = String(code).trim();

  try {
    const tokenRes = await pool.query(
      `SELECT id FROM password_reset_tokens
       WHERE LOWER(email) = $1 AND token = $2 AND used = FALSE AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [trimmedEmail, trimmedCode]
    );

    if (tokenRes.rows.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid or expired verification code.' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE admins SET password_hash = $1 WHERE LOWER(email) = $2', [hashedPassword, trimmedEmail]);
    await pool.query('UPDATE password_reset_tokens SET used = TRUE WHERE id = $1', [tokenRes.rows[0].id]);

    return res.json({ success: true, message: 'Password has been reset successfully. You can now sign in.' });
  } catch (err) {
    console.error('[Auth] Reset password error:', err);
    return res.status(500).json({ success: false, error: 'Failed to reset password.' });
  }
});

// Change Password - Verify current password and update to a new password
app.post(['/api/auth/change-password', '/auth/change-password'], async (req, res) => {
  const { email, currentPassword, newPassword } = req.body;

  if (!email || !currentPassword || !newPassword) {
    return res.status(400).json({
      success: false,
      error: 'Email, current password, and new password are required.',
    });
  }

  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({
      success: false,
      error: 'New password must be at least 8 characters long.',
    });
  }

  if (currentPassword === newPassword) {
    return res.status(400).json({
      success: false,
      error: 'New password must be different from your current password.',
    });
  }

  const trimmedEmail = String(email).trim().toLowerCase();

  try {
    const result = await pool.query('SELECT id, password_hash FROM admins WHERE LOWER(email) = $1', [trimmedEmail]);

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Administrator account not found.',
      });
    }

    const admin = result.rows[0];
    const isCurrentValid = await bcrypt.compare(currentPassword, admin.password_hash);

    if (!isCurrentValid) {
      return res.status(401).json({
        success: false,
        error: 'Current password is incorrect.',
      });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE admins SET password_hash = $1 WHERE id = $2', [hashedPassword, admin.id]);

    return res.json({ success: true, message: 'Admin password updated successfully.' });
  } catch (err) {
    console.error('[Auth] Change password error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update password.' });
  }
});

// Start server locally when not running in Vercel Serverless environment
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`[JMS Backend] PostgreSQL API Server running on port ${PORT}`);
  });
}

export default app;
