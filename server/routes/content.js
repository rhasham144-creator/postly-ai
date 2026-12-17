import express from 'express';
import { z } from 'zod';
import { db, nowIso, newId } from '../db.js';
import { requireAuth } from '../auth.js';
import {
  ApiError,
  validate,
  parseJson,
  sanitizeProfile,
  getUsageSummary,
  getPlanForUser,
  getFeatureFlags,
  createRateLimiter,
  monthStartIso,
  logUsage,
} from '../core.js';
import { hashPassword } from '../auth.js';
import { verifyPassword } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

const writeLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 240, keyPrefix: 'content-write' });

export const FONT_CHOICES = ['Inter', 'Space Grotesk', 'Oswald', 'Playfair Display', 'DM Serif Display', 'Syne', 'Bebas Neue', 'Manrope', 'Sora'];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|avif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/;

function imageUrlField(maxLength = 2_500_000) {
  return z
    .string()
    .max(maxLength, 'Image is too large')
    .refine((value) => IMAGE_DATA_URL_RE.test(value) || /^https:\/\/[^\s]+$/i.test(value), 'Unsupported image source');
}

// ---------- Profile / account ----------
const profileSchema = z.object({
  name: z.string().max(80).optional(),
  avatarUrl: z.string().max(1_500_000).optional(),
  businessName: z.string().max(120).optional(),
  bio: z.string().max(400).optional(),
  country: z.string().max(80).optional(),
  phone: z.string().max(40).optional(),
  website: z.string().max(200).optional(),
  timezone: z.string().max(60).optional(),
});

router.put('/profile', writeLimiter, async (req, res) => {
  const input = validate(profileSchema, req.body || {});
  const now = nowIso();
  if (input.name !== undefined) {
    await db.run('UPDATE users SET name = ?, updated_at = ? WHERE id = ?', [String(input.name).trim().slice(0, 80), now, req.user.id]);
  }
  if (input.avatarUrl !== undefined) {
    if (input.avatarUrl && input.avatarUrl.length > 0 && !/^https?:\/\/\S+$/i.test(input.avatarUrl) && !IMAGE_DATA_URL_RE.test(input.avatarUrl)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Avatar must be an image or https URL.');
    }
    await db.run('UPDATE users SET avatar_url = ?, updated_at = ? WHERE id = ?', [input.avatarUrl || null, now, req.user.id]);
  }
  const profileFields = ['businessName', 'bio', 'country', 'phone', 'website', 'timezone'];
  const cols = { businessName: 'business_name', bio: 'bio', country: 'country', phone: 'phone', website: 'website', timezone: 'timezone' };
  for (const field of profileFields) {
    if (input[field] !== undefined) {
      await db.run(`UPDATE profiles SET ${cols[field]} = ?, updated_at = ? WHERE user_id = ?`, [String(input[field]), now, req.user.id]);
    }
  }
  const user = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  const profile = await db.get('SELECT * FROM profiles WHERE user_id = ?', [req.user.id]);
  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatar_url || '',
      role: user.role,
      emailVerified: Boolean(user.email_verified),
      provider: user.provider,
    },
    profile: sanitizeProfile(profile),
  });
});

router.delete('/account', writeLimiter, async (req, res) => {
  const user = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (user.password_hash) {
    const password = String(req.body?.password || '');
    if (!verifyPassword(password, user.password_hash, user.password_salt)) {
      throw new ApiError(400, 'INVALID_PASSWORD', 'Enter your current password to confirm account deletion.');
    }
  } else if (req.body?.confirm !== 'DELETE') {
    throw new ApiError(400, 'CONFIRM_REQUIRED', 'Type DELETE to confirm account deletion.');
  }
  const uid = req.user.id;
  for (const table of [
    'sessions',
    'profiles',
    'projects',
    'generations',
    'brand_kits',
    'calendar_items',
    'usage_logs',
    'payments',
    'subscriptions',
    'messages',
    'conversations',
    'auth_tokens',
    'issues',
  ]) {
    await db.run(`DELETE FROM ${table} WHERE user_id = ?`, [uid]);
  }
  await db.run('DELETE FROM users WHERE id = ?', [uid]);
  res.clearCookie('postly_session', { path: '/' });
  res.json({ ok: true });
});

// ---------- Projects ----------
const projectCreateSchema = z.object({
  title: z.string().max(120).optional().default('Untitled project'),
  description: z.string().max(600).optional().default(''),
  folder: z.string().max(60).optional().default(''),
  type: z.enum(['poster', 'caption', 'campaign', 'design']).optional().default('poster'),
  data: z.record(z.string(), z.unknown()).optional().default({}),
  thumbnail: imageUrlField().optional().nullable(),
  generationId: z.string().max(80).optional().nullable(),
});

const projectUpdateSchema = z.object({
  title: z.string().max(120).optional(),
  description: z.string().max(600).optional(),
  folder: z.string().max(60).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  thumbnail: imageUrlField().optional().nullable(),
});

const toProject = (row, { full = true } = {}) => ({
  id: row.id,
  title: row.title,
  description: row.description,
  folder: row.folder,
  type: row.type,
  thumbnail: row.thumbnail || null,
  ...(full ? { data: parseJson(row.data, {}) } : {}),
  status: row.status,
  generationId: row.generation_id || null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

function assertSize(data) {
  const size = Buffer.byteLength(JSON.stringify(data || {}), 'utf8');
  if (size > 14 * 1024 * 1024) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Project data is too large to save.');
  return size;
}

async function assertProjectQuota(userId, extra = 1) {
  const { plan } = await getPlanForUser(userId);
  const count = Number((await db.get('SELECT COUNT(*) AS cnt FROM projects WHERE user_id = ?', [userId]))?.cnt || 0);
  const limit = plan.limits.projects;
  if (limit >= 0 && count + extra > limit) {
    throw new ApiError(
      403,
      'PLAN_LIMIT_REACHED',
      `Your ${plan.name} workspace stores up to ${limit} projects. Upgrade your plan to save more.`,
    );
  }
}

router.get('/projects', async (req, res) => {
  const search = String(req.query.search || '').trim();
  const folder = req.query.folder === undefined ? null : String(req.query.folder);
  const type = req.query.type ? String(req.query.type) : null;
  const clauses = ['user_id = ?'];
  const params = [req.user.id];
  if (search) {
    clauses.push('(LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(folder) LIKE ?)');
    const like = `%${search.toLowerCase().replace(/[%_]/g, '\\$&')}%`;
    params.push(like, like, like);
  }
  if (folder !== null && folder !== 'all') {
    if (folder === '__none__') clauses.push("folder = ''");
    else {
      clauses.push('folder = ?');
      params.push(folder);
    }
  }
  if (type) {
    clauses.push('type = ?');
    params.push(type);
  }
  const rows = await db.all(`SELECT * FROM projects WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC LIMIT 300`, params);
  const folders = await db.all('SELECT folder, COUNT(*) AS cnt FROM projects WHERE user_id = ? GROUP BY folder', [req.user.id]);
  res.json({
    projects: rows.map((row) => toProject(row, { full: false })),
    folders: folders.map((f) => ({ name: f.folder || '', count: Number(f.cnt) || 0 })),
  });
});

router.post('/projects', writeLimiter, async (req, res) => {
  const input = validate(projectCreateSchema, req.body || {});
  assertSize(input.data);
  await assertProjectQuota(req.user.id);
  const now = nowIso();
  const id = newId('prj');
  await db.run(
    `INSERT INTO projects (id, user_id, title, description, folder, type, thumbnail, data, status, generation_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'saved', ?, ?, ?)`,
    [
      id,
      req.user.id,
      (input.title || 'Untitled project').trim().slice(0, 120) || 'Untitled project',
      input.description || '',
      (input.folder || '').trim().slice(0, 60),
      input.type,
      input.thumbnail || null,
      JSON.stringify(input.data || {}),
      input.generationId || null,
      now,
      now,
    ],
  );
  const row = await db.get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [id, req.user.id]);
  res.status(201).json({ project: toProject(row) });
});

router.get('/projects/:id', async (req, res) => {
  const row = await db.get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Project not found.');
  res.json({ project: toProject(row) });
});

router.put('/projects/:id', writeLimiter, async (req, res) => {
  const input = validate(projectUpdateSchema, req.body || {});
  const existing = await db.get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Project not found.');
  const now = nowIso();
  const updates = [];
  const params = [];
  if (input.title !== undefined) {
    updates.push('title = ?');
    params.push(input.title.trim().slice(0, 120) || existing.title);
  }
  if (input.description !== undefined) {
    updates.push('description = ?');
    params.push(input.description);
  }
  if (input.folder !== undefined) {
    updates.push('folder = ?');
    params.push(input.folder.trim().slice(0, 60));
  }
  if (input.data !== undefined) {
    assertSize(input.data);
    updates.push('data = ?');
    params.push(JSON.stringify(input.data));
  }
  if (input.thumbnail !== undefined) {
    updates.push('thumbnail = ?');
    params.push(input.thumbnail || null);
  }
  updates.push('updated_at = ?');
  params.push(now, req.params.id, req.user.id);
  await db.run(`UPDATE projects SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`, params);
  const row = await db.get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ project: toProject(row) });
});

router.post('/projects/:id/duplicate', writeLimiter, async (req, res) => {
  const existing = await db.get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Project not found.');
  await assertProjectQuota(req.user.id);
  const now = nowIso();
  const id = newId('prj');
  const title = `${existing.title} (copy)`.slice(0, 120);
  await db.run(
    `INSERT INTO projects (id, user_id, title, description, folder, type, thumbnail, data, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'saved', ?, ?)`,
    [id, req.user.id, title, existing.description, existing.folder, existing.type, existing.thumbnail, existing.data, now, now],
  );
  const row = await db.get('SELECT * FROM projects WHERE id = ?', [id]);
  res.status(201).json({ project: toProject(row) });
});

router.delete('/projects/:id', writeLimiter, async (req, res) => {
  const existing = await db.get('SELECT id FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Project not found.');
  await db.run('DELETE FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  await db.run("UPDATE calendar_items SET project_id = NULL WHERE project_id = ? AND user_id = ?", [req.params.id, req.user.id]);
  res.json({ ok: true });
});

router.post('/folders/rename', writeLimiter, async (req, res) => {
  const input = validate(z.object({ from: z.string().max(60), to: z.string().max(60) }), req.body || {});
  const from = input.from.trim();
  const to = input.to.trim();
  if (!from) throw new ApiError(400, 'VALIDATION_ERROR', 'Folder name is required.');
  await db.run('UPDATE projects SET folder = ?, updated_at = ? WHERE user_id = ? AND folder = ?', [to, nowIso(), req.user.id, from]);
  res.json({ ok: true });
});

// ---------- Brand kits ----------
const DEFAULT_COLORS = { primary: '#4f7cff', secondary: '#8b5cf6', accent: '#22d3ee', background: '#0b0b0f', text: '#ffffff' };
const DEFAULT_FONTS = { heading: 'Space Grotesk', body: 'Inter' };
const DEFAULT_CONTACT = { email: '', phone: '', website: '', address: '', social: '' };

const hex = z.string().regex(HEX_RE, 'Use a hex color like #4F7CFF');
const brandKitSchema = z.object({
  name: z.string().max(60).optional().default('My brand'),
  businessName: z.string().max(120).optional().default(''),
  slogan: z.string().max(160).optional().default(''),
  logoUrl: z.union([imageUrlField(), z.literal(''), z.null()]).optional(),
  colors: z
    .object({ primary: hex.optional(), secondary: hex.optional(), accent: hex.optional(), background: hex.optional(), text: hex.optional() })
    .optional(),
  fonts: z.object({ heading: z.enum(FONT_CHOICES).optional(), body: z.enum(FONT_CHOICES).optional() }).optional(),
  contact: z
    .object({
      email: z.string().max(120).optional(),
      phone: z.string().max(40).optional(),
      website: z.string().max(160).optional(),
      address: z.string().max(200).optional(),
      social: z.string().max(120).optional(),
    })
    .optional(),
  isDefault: z.boolean().optional(),
});

const toBrandKit = (row) => ({
  id: row.id,
  name: row.name,
  businessName: row.business_name || '',
  slogan: row.slogan || '',
  logoUrl: row.logo_url || null,
  colors: { ...DEFAULT_COLORS, ...parseJson(row.colors, {}) },
  fonts: { ...DEFAULT_FONTS, ...parseJson(row.fonts, {}) },
  contact: { ...DEFAULT_CONTACT, ...parseJson(row.contact, {}) },
  isDefault: Boolean(row.is_default),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

router.get('/brand-kits', async (req, res) => {
  const rows = await db.all('SELECT * FROM brand_kits WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC', [req.user.id]);
  res.json({ brandKits: rows.map(toBrandKit) });
});

router.post('/brand-kits', writeLimiter, async (req, res) => {
  const input = validate(brandKitSchema, req.body || {});
  const { plan } = await getPlanForUser(req.user.id);
  const count = Number((await db.get('SELECT COUNT(*) AS cnt FROM brand_kits WHERE user_id = ?', [req.user.id]))?.cnt || 0);
  const limit = plan.limits.brandKits;
  if (limit >= 0 && count >= limit) {
    throw new ApiError(403, 'PLAN_LIMIT_REACHED', `Your ${plan.name} workspace includes ${limit} brand kit${limit === 1 ? '' : 's'}. Upgrade to add more brand workspaces.`);
  }
  const now = nowIso();
  const id = newId('brd');
  const makeDefault = input.isDefault === true || count === 0;
  if (makeDefault) await db.run('UPDATE brand_kits SET is_default = 0 WHERE user_id = ?', [req.user.id]);
  await db.run(
    `INSERT INTO brand_kits (id, user_id, name, business_name, slogan, logo_url, colors, fonts, contact, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      req.user.id,
      input.name.trim().slice(0, 60) || 'My brand',
      input.businessName,
      input.slogan,
      input.logoUrl || null,
      JSON.stringify({ ...DEFAULT_COLORS, ...(input.colors || {}) }),
      JSON.stringify({ ...DEFAULT_FONTS, ...(input.fonts || {}) }),
      JSON.stringify({ ...DEFAULT_CONTACT, ...(input.contact || {}) }),
      makeDefault ? 1 : 0,
      now,
      now,
    ],
  );
  const row = await db.get('SELECT * FROM brand_kits WHERE id = ?', [id]);
  res.status(201).json({ brandKit: toBrandKit(row) });
});

router.put('/brand-kits/:id', writeLimiter, async (req, res) => {
  const input = validate(brandKitSchema.partial(), req.body || {});
  const existing = await db.get('SELECT * FROM brand_kits WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Brand kit not found.');
  const now = nowIso();
  if (input.isDefault === true) await db.run('UPDATE brand_kits SET is_default = 0 WHERE user_id = ?', [req.user.id]);
  const colors = { ...parseJson(existing.colors, {}), ...(input.colors || {}) };
  const fonts = { ...parseJson(existing.fonts, {}), ...(input.fonts || {}) };
  const contact = { ...parseJson(existing.contact, {}), ...(input.contact || {}) };
  await db.run(
    `UPDATE brand_kits SET name = ?, business_name = ?, slogan = ?, logo_url = ?, colors = ?, fonts = ?, contact = ?, is_default = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    [
      input.name !== undefined ? input.name.trim().slice(0, 60) || existing.name : existing.name,
      input.businessName !== undefined ? input.businessName : existing.business_name,
      input.slogan !== undefined ? input.slogan : existing.slogan,
      input.logoUrl !== undefined ? input.logoUrl || null : existing.logo_url,
      JSON.stringify(colors),
      JSON.stringify(fonts),
      JSON.stringify(contact),
      input.isDefault === true ? 1 : existing.is_default,
      now,
      req.params.id,
      req.user.id,
    ],
  );
  const row = await db.get('SELECT * FROM brand_kits WHERE id = ?', [req.params.id]);
  res.json({ brandKit: toBrandKit(row) });
});

router.post('/brand-kits/:id/default', writeLimiter, async (req, res) => {
  const existing = await db.get('SELECT id FROM brand_kits WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Brand kit not found.');
  await db.run('UPDATE brand_kits SET is_default = 0 WHERE user_id = ?', [req.user.id]);
  await db.run('UPDATE brand_kits SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?', [nowIso(), req.params.id, req.user.id]);
  res.json({ ok: true });
});

router.delete('/brand-kits/:id', writeLimiter, async (req, res) => {
  const existing = await db.get('SELECT * FROM brand_kits WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Brand kit not found.');
  await db.run('DELETE FROM brand_kits WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (existing.is_default) {
    const next = await db.get('SELECT id FROM brand_kits WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1', [req.user.id]);
    if (next) await db.run('UPDATE brand_kits SET is_default = 1 WHERE id = ?', [next.id]);
  }
  await db.run('UPDATE conversations SET brand_kit_id = NULL WHERE brand_kit_id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ ok: true });
});

// ---------- Content calendar ----------
const calendarSchema = z.object({
  title: z.string().max(140).optional().default(''),
  caption: z.string().max(4000).optional().default(''),
  platform: z.enum(['instagram', 'facebook', 'tiktok', 'linkedin', 'x', 'threads', 'pinterest', 'youtube']).optional().default('instagram'),
  category: z.enum(['promo', 'product', 'behind-the-scenes', 'educational', 'story', 'offer', 'event', 'ugc', 'other']).optional().default('promo'),
  status: z.enum(['idea', 'draft', 'ready', 'published']).optional().default('idea'),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  scheduledTime: z.string().max(8).optional().default(''),
  projectId: z.string().max(80).optional().nullable(),
  generationId: z.string().max(80).optional().nullable(),
});

const toCalendarItem = (row) => ({
  id: row.id,
  title: row.title,
  caption: row.caption,
  platform: row.platform,
  category: row.category,
  status: row.status,
  scheduledDate: row.scheduled_date,
  scheduledTime: row.scheduled_time || '',
  projectId: row.project_id || null,
  generationId: row.generation_id || null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

router.get('/calendar', async (req, res) => {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? String(req.query.from) : '1970-01-01';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? String(req.query.to) : '9999-12-31';
  const rows = await db.all(
    'SELECT * FROM calendar_items WHERE user_id = ? AND scheduled_date >= ? AND scheduled_date <= ? ORDER BY scheduled_date ASC, scheduled_time ASC, created_at ASC',
    [req.user.id, from, to],
  );
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter(Boolean))];
  const projects = {};
  for (const pid of projectIds) {
    const p = await db.get('SELECT id, title, thumbnail, type FROM projects WHERE id = ? AND user_id = ?', [pid, req.user.id]);
    if (p) projects[p.id] = { id: p.id, title: p.title, thumbnail: p.thumbnail || null, type: p.type };
  }
  res.json({ items: rows.map(toCalendarItem), projects });
});

router.post('/calendar', writeLimiter, async (req, res) => {
  const input = validate(calendarSchema, req.body || {});
  if (!input.title.trim() && !input.caption.trim()) throw new ApiError(400, 'VALIDATION_ERROR', 'Add a title or caption for this content item.');
  if (input.projectId) {
    const p = await db.get('SELECT id FROM projects WHERE id = ? AND user_id = ?', [input.projectId, req.user.id]);
    if (!p) throw new ApiError(400, 'VALIDATION_ERROR', 'Attached project was not found.');
  }
  const now = nowIso();
  const id = newId('cal');
  await db.run(
    `INSERT INTO calendar_items (id, user_id, title, caption, platform, category, status, scheduled_date, scheduled_time, project_id, generation_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      req.user.id,
      input.title.trim(),
      input.caption,
      input.platform,
      input.category,
      input.status,
      input.scheduledDate,
      input.scheduledTime,
      input.projectId || null,
      input.generationId || null,
      now,
      now,
    ],
  );
  const row = await db.get('SELECT * FROM calendar_items WHERE id = ?', [id]);
  res.status(201).json({ item: toCalendarItem(row) });
});

router.put('/calendar/:id', writeLimiter, async (req, res) => {
  const input = validate(calendarSchema.partial(), req.body || {});
  const existing = await db.get('SELECT * FROM calendar_items WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Calendar item not found.');
  if (input.projectId) {
    const p = await db.get('SELECT id FROM projects WHERE id = ? AND user_id = ?', [input.projectId, req.user.id]);
    if (!p) throw new ApiError(400, 'VALIDATION_ERROR', 'Attached project was not found.');
  }
  const next = {
    title: input.title !== undefined ? input.title.trim() : existing.title,
    caption: input.caption !== undefined ? input.caption : existing.caption,
    platform: input.platform ?? existing.platform,
    category: input.category ?? existing.category,
    status: input.status ?? existing.status,
    scheduledDate: input.scheduledDate ?? existing.scheduled_date,
    scheduledTime: input.scheduledTime !== undefined ? input.scheduledTime : existing.scheduled_time,
    projectId: input.projectId !== undefined ? input.projectId || null : existing.project_id,
    generationId: input.generationId !== undefined ? input.generationId || null : existing.generation_id,
  };
  await db.run(
    `UPDATE calendar_items SET title = ?, caption = ?, platform = ?, category = ?, status = ?, scheduled_date = ?, scheduled_time = ?, project_id = ?, generation_id = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
    [
      next.title,
      next.caption,
      next.platform,
      next.category,
      next.status,
      next.scheduledDate,
      next.scheduledTime,
      next.projectId,
      next.generationId,
      nowIso(),
      req.params.id,
      req.user.id,
    ],
  );
  const row = await db.get('SELECT * FROM calendar_items WHERE id = ?', [req.params.id]);
  res.json({ item: toCalendarItem(row) });
});

router.delete('/calendar/:id', writeLimiter, async (req, res) => {
  const existing = await db.get('SELECT id FROM calendar_items WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Calendar item not found.');
  await db.run('DELETE FROM calendar_items WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ ok: true });
});

// ---------- Generations ----------
const toGeneration = (row, full = true) => ({
  id: row.id,
  projectId: row.project_id || null,
  kind: row.kind,
  provider: row.provider,
  model: row.model,
  prompt: full ? row.prompt : undefined,
  result: full ? parseJson(row.result, {}) : undefined,
  imageUrl: row.image_url || null,
  tokensIn: Number(row.tokens_in) || 0,
  tokensOut: Number(row.tokens_out) || 0,
  createdAt: row.created_at,
});

router.get('/generations', async (req, res) => {
  const kind = req.query.kind ? String(req.query.kind) : null;
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const params = [req.user.id];
  let where = 'user_id = ?';
  if (kind) {
    where += ' AND kind = ?';
    params.push(kind);
  }
  const rows = await db.all(`SELECT * FROM generations WHERE ${where} ORDER BY created_at DESC LIMIT ${limit}`, params);
  res.json({ generations: rows.map((r) => toGeneration(r)) });
});

router.get('/generations/:id', async (req, res) => {
  const row = await db.get('SELECT * FROM generations WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Generation not found.');
  res.json({ generation: toGeneration(row) });
});

// ---------- Overview / analytics ----------
router.get('/overview', async (req, res) => {
  const uid = req.user.id;
  const { plan, subscription } = await getPlanForUser(uid);
  const usage = await getUsageSummary(uid);
  const recentProjects = await db.all('SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 6', [uid]);
  const recentGenerations = await db.all('SELECT * FROM generations WHERE user_id = ? ORDER BY created_at DESC LIMIT 6', [uid]);
  const savedDesigns = Number((await db.get("SELECT COUNT(*) AS cnt FROM projects WHERE user_id = ? AND type = 'poster'", [uid]))?.cnt || 0);
  const captionsCount = Number((await db.get("SELECT COUNT(*) AS cnt FROM generations WHERE user_id = ? AND kind = 'caption'", [uid]))?.cnt || 0);
  const totalGenerations = Number((await db.get('SELECT COUNT(*) AS cnt FROM generations WHERE user_id = ?', [uid]))?.cnt || 0);
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = await db.all(
    'SELECT * FROM calendar_items WHERE user_id = ? AND scheduled_date >= ? ORDER BY scheduled_date ASC LIMIT 4',
    [uid, today],
  );
  const defaultBrand = await db.get('SELECT * FROM brand_kits WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC LIMIT 1', [uid]);
  const flags = await getFeatureFlags();
  res.json({
    plan,
    subscription,
    usage,
    recentProjects: recentProjects.map((r) => toProject(r, { full: false })),
    recentGenerations: recentGenerations.map((r) => toGeneration(r)),
    stats: { savedDesigns, captionsCount, totalGenerations },
    upcoming: upcoming.map(toCalendarItem),
    defaultBrandKit: defaultBrand ? toBrandKit(defaultBrand) : null,
    featureFlags: flags,
  });
});

function dayRange(days) {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return start.toISOString();
}

router.get('/analytics', async (req, res) => {
  const uid = req.user.id;
  const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 90);
  const since = dayRange(days);
  const { plan, subscription } = await getPlanForUser(uid);
  const usage = await getUsageSummary(uid);

  const usageRows = await db.all(
    'SELECT substr(created_at, 1, 10) AS day, action, COUNT(*) AS cnt, COALESCE(SUM(tokens_in + tokens_out), 0) AS tokens FROM usage_logs WHERE user_id = ? AND created_at >= ? GROUP BY substr(created_at, 1, 10), action ORDER BY day ASC',
    [uid, since],
  );
  const byDay = {};
  for (const row of usageRows) {
    const day = byDay[row.day] || { day: row.day, caption: 0, poster: 0, assistant: 0, failed: 0, tokens: 0 };
    if (day[row.action] !== undefined) day[row.action] += Number(row.cnt) || 0;
    day.tokens += Number(row.tokens) || 0;
    byDay[row.day] = day;
  }
  const series = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(since);
    d.setUTCDate(d.getUTCDate() + i);
    const key = d.toISOString().slice(0, 10);
    series.push(byDay[key] || { day: key, caption: 0, poster: 0, assistant: 0, tokens: 0 });
  }

  const actionTotals = await db.all(
    "SELECT action, COUNT(*) AS cnt, COALESCE(SUM(tokens_in + tokens_out), 0) AS tokens FROM usage_logs WHERE user_id = ? AND created_at >= ? AND status = 'success' GROUP BY action",
    [uid, since],
  );
  const errors = Number(
    (await db.get("SELECT COUNT(*) AS cnt FROM usage_logs WHERE user_id = ? AND created_at >= ? AND status <> 'success'", [uid, since]))?.cnt || 0,
  );
  const kinds = await db.all('SELECT kind, COUNT(*) AS cnt FROM generations WHERE user_id = ? GROUP BY kind', [uid]);
  const statuses = await db.all('SELECT status, COUNT(*) AS cnt FROM calendar_items WHERE user_id = ? GROUP BY status', [uid]);
  const platforms = await db.all(
    'SELECT platform, COUNT(*) AS cnt FROM calendar_items WHERE user_id = ? GROUP BY platform ORDER BY cnt DESC',
    [uid],
  );
  const projectsByType = await db.all('SELECT type, COUNT(*) AS cnt FROM projects WHERE user_id = ? GROUP BY type', [uid]);
  const topCaptions = await db.all(
    "SELECT id, kind, result, created_at FROM generations WHERE user_id = ? AND kind IN ('caption','poster') ORDER BY created_at DESC LIMIT 5",
    [uid],
  );
  res.json({
    days,
    series,
    totals: {
      caption: Number(actionTotals.find((r) => r.action === 'caption')?.cnt || 0),
      poster: Number(actionTotals.find((r) => r.action === 'poster')?.cnt || 0),
      assistant: Number(actionTotals.find((r) => r.action === 'assistant')?.cnt || 0),
      tokens: actionTotals.reduce((sum, r) => sum + (Number(r.tokens) || 0), 0),
      errors,
    },
    kinds: Object.fromEntries(kinds.map((k) => [k.kind, Number(k.cnt) || 0])),
    calendarStatuses: Object.fromEntries(statuses.map((s) => [s.status, Number(s.cnt) || 0])),
    platforms: platforms.map((p) => ({ platform: p.platform, count: Number(p.cnt) || 0 })),
    projectsByType: Object.fromEntries(projectsByType.map((p) => [p.type, Number(p.cnt) || 0])),
    usage,
    plan,
    subscription,
    recentGenerations: topCaptions.map((r) => toGeneration(r)),
  });
});

// ---------- Issues (user) ----------
router.get('/issues', async (req, res) => {
  const rows = await db.all('SELECT * FROM issues WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json({
    issues: rows.map((r) => ({
      id: r.id,
      subject: r.subject,
      description: r.description,
      category: r.category,
      status: r.status,
      adminNote: r.admin_note || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

router.post('/issues', writeLimiter, async (req, res) => {
  const input = validate(
    z.object({
      subject: z.string().min(3, 'Add a short subject').max(140),
      description: z.string().min(10, 'Describe the issue in at least 10 characters').max(3000),
      category: z.enum(['bug', 'billing', 'ai-output', 'account', 'general']).optional().default('general'),
    }),
    req.body || {},
  );
  const now = nowIso();
  const id = newId('iss');
  await db.run('INSERT INTO issues (id, user_id, subject, description, category, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    id,
    req.user.id,
    input.subject.trim(),
    input.description.trim(),
    input.category,
    'open',
    now,
    now,
  ]);
  const row = await db.get('SELECT * FROM issues WHERE id = ?', [id]);
  res.status(201).json({
    issue: { id: row.id, subject: row.subject, description: row.description, category: row.category, status: row.status, adminNote: '', createdAt: row.created_at, updatedAt: row.updated_at },
  });
});

// ---------- Uploads ----------
const uploadLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 40, keyPrefix: 'upload' });
router.post('/uploads', uploadLimiter, async (req, res) => {
  const input = validate(
    z.object({
      kind: z.enum(['logo', 'product', 'avatar', 'poster']).optional().default('logo'),
      dataUrl: z.string().max(6_000_000, 'Image exceeds upload limit'),
    }),
    req.body || {},
  );
  const maxBytes = input.kind === 'poster' ? 4_000_000 : 2_500_000;
  if (Buffer.byteLength(input.dataUrl, 'utf8') > maxBytes) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `Image is too large. Please keep uploaded images under ${(maxBytes / 1_000_000).toFixed(1)} MB.`);
  }
  if (!IMAGE_DATA_URL_RE.test(input.dataUrl)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Only PNG, JPG, WEBP, AVIF or SVG images are supported.');
  }
  if (/svg\+xml/.test(input.dataUrl) && /<script|onload=|onerror=|javascript:/i.test(Buffer.from(input.dataUrl.split(',')[1] || '', 'base64').toString('utf8'))) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'SVG contains unsupported active content.');
  }
  res.json({ url: input.dataUrl, kind: input.kind });
});

export default router;
