import express from 'express';
import { z } from 'zod';
import { db, nowIso, newId } from '../db.js';
import { requireAuth } from '../auth.js';
import {
  ApiError,
  validate,
  parseJson,
  getFeatureFlags,
  getPlanForUser,
  getUsageSummary,
  assertFeature,
  logUsage,
  createRateLimiter,
} from '../core.js';
import { chatCompletion, jsonCompletion, generateImage, aiConfigured } from '../ai.js';

const router = express.Router();
router.use(requireAuth);

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const hexColor = z.string().regex(HEX_RE, 'Use a 6-digit hex color like #1a2b3c');
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|avif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/;
const imageSource = z
  .string()
  .max(2_500_000, 'Image is too large')
  .refine((value) => IMAGE_DATA_URL_RE.test(value) || /^https:\/\/[^\s]+$/i.test(value), 'Unsupported image source');

export const POSTER_STYLES = [
  'Luxury',
  'Minimal',
  'Modern',
  'Professional',
  'Streetwear',
  'E-commerce',
  'Restaurant',
  'Technology',
  'Beauty',
  'Agriculture',
  'Corporate',
];
export const BASIC_STYLES = ['Minimal', 'Modern', 'Professional'];
export const POSTER_FORMATS = ['square', 'portrait', 'story', 'landscape', 'banner'];
export const PLATFORMS = ['instagram', 'facebook', 'tiktok', 'linkedin', 'x', 'threads', 'pinterest', 'youtube'];
export const BASIC_TONES = ['Friendly', 'Professional', 'Casual'];
export const ALL_TONES = [
  'Friendly',
  'Professional',
  'Casual',
  'Playful',
  'Bold',
  'Luxury',
  'Persuasive',
  'Inspirational',
  'Witty',
  'Urgent',
  'Storytelling',
  'Confident',
];
export const OBJECTIVES = ['Engagement', 'Sales', 'Brand awareness', 'Lead generation', 'Traffic', 'Community growth', 'Product launch'];

const STYLE_ART_DIRECTION = {
  Luxury: 'deep charcoal and champagne gold palette, soft dramatic rim lighting, velvet textures, editorial fashion photography, generous empty space, elegant and restrained',
  Minimal: 'clean bright or neutral backdrop, soft diffused daylight, lots of calm negative space, single hero object, quiet Scandinavian minimalism',
  Modern: 'vibrant contemporary studio scene, bold geometric composition, crisp shadows, electric color accents, design-forward and fresh',
  Professional: 'premium studio lighting, refined neutral tones, sharp focus, polished commercial advertising aesthetic, trustworthy and clean',
  Streetwear: 'urban night streetscape, concrete textures, grainy neon glow, high-contrast editorial street photography, raw energetic attitude',
  'E-commerce': 'bright seamless studio backdrop, soft product shadow, clean commercial product photography, colorful catalog aesthetic, crisp detail',
  Restaurant: 'warm golden hour ambience, rustic wooden table textures, appetizing food styling, shallow depth of field, cozy editorial food photography',
  Technology: 'dark futuristic gradient environment, glass and metal surfaces, subtle glowing circuitry light accents, crisp macro detail, sleek sci-fi minimalism',
  Beauty: 'soft pastel studio light, dewy glassy textures, silk and cream tones, delicate floral or water droplets, clean cosmetic editorial photography',
  Agriculture: 'golden sunrise over lush green fields, natural organic textures, fresh harvest details, warm wholesome sunlight, authentic farm-to-table mood',
  Corporate: 'architectural glass office elegance, cool blue-grey tones, crisp daylight, subtle abstract business geometry, premium consulting aesthetic',
};

const FORMAT_SPECS = {
  square: { size: '1024x1024', label: 'square 1:1' },
  portrait: { size: '1024x1536', label: 'portrait 4:5' },
  story: { size: '1024x1536', label: 'vertical story 9:16' },
  landscape: { size: '1536x1024', label: 'wide landscape' },
  banner: { size: '1536x1024', label: 'wide advertising banner' },
};

const VARIATION_ANGLES = [
  '',
  'Alternative art direction: shift the camera angle and lighting mood, keep the same palette but create a clearly different composition.',
  'Alternative art direction: explore a bolder graphical composition with stronger color blocking and dynamic shapes.',
  'Alternative art direction: create an airy, atmospheric interpretation with softer light and deeper negative space.',
];

const captionLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 20, keyPrefix: 'ai-caption' });
const hashtagLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 20, keyPrefix: 'ai-hashtag' });
const posterLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 8, keyPrefix: 'ai-poster' });
const assistantLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 24, keyPrefix: 'ai-assistant' });

function planDisplay(plan) {
  return plan.name;
}

async function enforceUsage(req, { feature, usageKey, actionLabel }) {
  const flags = await getFeatureFlags();
  assertFeature(flags, feature);
  const { plan } = await getPlanForUser(req.user.id);
  const usage = await getUsageSummary(req.user.id);
  const entry = usage[usageKey];
  if (entry.limit <= 0) {
    throw new ApiError(
      403,
      'PLAN_UPGRADE',
      `${actionLabel} is not included in the ${planDisplay(plan)} plan. Upgrade to Pro or Agency to unlock it.`,
    );
  }
  if (entry.limit >= 0 && entry.used >= entry.limit) {
    throw new ApiError(
      403,
      'PLAN_LIMIT_REACHED',
      `You have used all ${entry.limit} ${actionLabel.toLowerCase()} credits in your ${planDisplay(plan)} plan this month. Upgrade for more.`,
    );
  }
  return { plan, usage };
}

async function recordFailure(req, action, model, meta, error) {
  try {
    await logUsage({
      userId: req.user.id,
      action,
      model,
      status: 'error',
      meta: { ...meta, code: error?.code || 'ERROR', message: String(error?.message || '').slice(0, 200) },
    });
  } catch {
    /* usage failure logging must not mask the original error */
  }
}

function asArrayOfStrings(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item : item && typeof item === 'object' ? item.tag || item.text || '' : String(item ?? '')))
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---------------- Caption generation ----------------
const captionSchema = z.object({
  platform: z.enum(PLATFORMS).optional().default('instagram'),
  niche: z.string().max(120).optional().default(''),
  product: z.string().max(160).optional().default(''),
  description: z.string().max(1500).optional().default(''),
  audience: z.string().max(200).optional().default(''),
  tone: z.string().max(40).optional().default('Professional'),
  objective: z.string().max(60).optional().default('Engagement'),
});

router.post('/caption', captionLimiter, async (req, res) => {
  const input = validate(captionSchema, req.body || {});
  const { plan } = await enforceUsage(req, { feature: 'caption', usageKey: 'captions', actionLabel: 'AI caption generation' });
  if (!plan.limits.advancedCaptions && !BASIC_TONES.includes(input.tone)) {
    throw new ApiError(403, 'PLAN_UPGRADE', `The "${input.tone}" tone is an advanced caption style available on Pro and Agency plans. Choose ${BASIC_TONES.join(', ')}, or upgrade to unlock all 12 tones.`);
  }
  if (!input.product.trim() && !input.description.trim() && !input.niche.trim()) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Tell us about the product, business niche or post so the AI has context.');
  }
  const platformLabel = input.platform === 'x' ? 'X (Twitter)' : input.platform[0].toUpperCase() + input.platform.slice(1);
  const system = `You are Postly AI's senior social media copywriter. You write scroll-stopping, platform-native copy that sounds human, specific and on-brand. Never use hollow buzzwords or generic filler. Respond with ONLY a valid JSON object using exactly this shape:
{"captions":{"main":"string","short":"string","professional":"string"},"hook":"string","cta":"string","hashtags":["#tag"],"tips":["string"]}
Rules:
- "main" is a complete, high-performing caption (2-4 sentences or lines with natural line breaks) ready to publish on ${platformLabel}.
- "short" is a punchy one-liner caption under 120 characters.
- "professional" is a polished, polished brand-voice caption suited for a business page.
- "hook" is a scroll-stopping opening line.
- "cta" is a single clear call to action.
- "hashtags" contains 10-14 relevant hashtags mixing broad, niche and branded tags, each starting with #, no spaces. Prefer tags that genuinely fit the topic.
- "tips" contains 3 short, specific posting or engagement tips for the chosen objective.
- Do not mention that you are an AI.`;

  const userPrompt = [
    `Platform: ${platformLabel}`,
    `Business niche: ${input.niche || 'not specified'}`,
    `Product or service: ${input.product || 'not specified'}`,
    `Post description: ${input.description || 'not specified'}`,
    `Target audience: ${input.audience || 'general audience'}`,
    `Tone of voice: ${input.tone}`,
    `Marketing objective: ${input.objective}`,
  ].join('\n');

  try {
    const completion = await jsonCompletion({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.85,
      maxTokens: 1400,
    });
    const json = completion.json || {};
    const captionsRaw = json.captions && typeof json.captions === 'object' ? json.captions : {};
    const main = String(captionsRaw.main || '').trim();
    const short = String(captionsRaw.short || '').trim();
    const professional = String(captionsRaw.professional || '').trim();
    const hook = String(json.hook || '').trim();
    const cta = String(json.cta || '').trim();
    if (!main || !short || !professional) {
      throw new ApiError(502, 'AI_BAD_SHAPE', 'The AI provider returned an incomplete caption set. Please regenerate.');
    }
    let hashtags = asArrayOfStrings(json.hashtags).map((tag) => (tag.startsWith('#') ? tag : `#${tag.replace(/\s+/g, '')}`));
    hashtags = [...new Set(hashtags.map((t) => t.replace(/[^#\w]/g, '')))].filter((t) => t.length > 1).slice(0, 16);
    const tips = asArrayOfStrings(json.tips).slice(0, 4);
    const result = {
      captions: { main, short, professional },
      hook: hook || main.split('\n')[0].slice(0, 140),
      cta: cta || '',
      hashtags,
      tips,
      meta: { platform: input.platform, tone: input.tone, objective: input.objective, niche: input.niche, product: input.product, audience: input.audience },
    };
    const generationId = newId('gen');
    await db.run(
      `INSERT INTO generations (id, user_id, kind, provider, model, prompt, result, tokens_in, tokens_out, created_at)
       VALUES (?, ?, 'caption', 'openai', ?, ?, ?, ?, ?, ?)`,
      [generationId, req.user.id, completion.model, userPrompt, JSON.stringify(result), completion.tokensIn, completion.tokensOut, nowIso()],
    );
    await logUsage({
      userId: req.user.id,
      action: 'caption',
      model: completion.model,
      tokensIn: completion.tokensIn,
      tokensOut: completion.tokensOut,
      meta: { tool: 'caption', platform: input.platform, tone: input.tone },
    });
    const usage = await getUsageSummary(req.user.id);
    res.json({ generationId, result, usage });
  } catch (error) {
    if (error instanceof ApiError) {
      await recordFailure(req, 'caption', null, { tool: 'caption' }, error);
      throw error;
    }
    throw error;
  }
});

// ---------------- Hashtag research ----------------
const hashtagSchema = z.object({
  niche: z.string().min(2, 'Add your niche').max(120),
  topic: z.string().max(200).optional().default(''),
  platform: z.enum(PLATFORMS).optional().default('instagram'),
  count: z.coerce.number().int().min(5).max(30).optional().default(15),
});

router.post('/hashtags', hashtagLimiter, async (req, res) => {
  const input = validate(hashtagSchema, req.body || {});
  await enforceUsage(req, { feature: 'caption', usageKey: 'captions', actionLabel: 'Hashtag research' });
  const platformLabel = input.platform === 'x' ? 'X (Twitter)' : input.platform;
  const system = `You are Postly AI's hashtag strategist. Return ONLY valid JSON: {"hashtags":[{"tag":"#tag","reach":"broad|medium|niche","reason":"short reason"}],"tips":["string"]}. Provide exactly ${input.count} hashtags for ${platformLabel}, mixing reach levels, each starting with # and containing no spaces. "tips" has 3 concise hashtag strategy tips.`;

  const userPrompt = `Niche: ${input.niche}\nTopic: ${input.topic || input.niche}\nPlatform: ${platformLabel}`;
  try {
    const completion = await jsonCompletion({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.6,
      maxTokens: 1200,
    });
    const json = completion.json || {};
    const list = Array.isArray(json.hashtags) ? json.hashtags : [];
    const hashtags = [];
    for (const item of list) {
      const raw = typeof item === 'string' ? item : item?.tag;
      if (!raw) continue;
      const tag = `#${String(raw).replace(/^#/, '').replace(/[^#\w]/g, '')}`;
      if (tag.length < 2) continue;
      const reach = ['broad', 'medium', 'niche'].includes(String(item?.reach || '').toLowerCase())
        ? String(item.reach).toLowerCase()
        : 'medium';
      const reason = typeof item?.reason === 'string' ? item.reason.slice(0, 140) : '';
      if (!hashtags.find((h) => h.tag.toLowerCase() === tag.toLowerCase())) hashtags.push({ tag, reach, reason });
    }
    if (hashtags.length === 0) throw new ApiError(502, 'AI_BAD_SHAPE', 'The AI provider returned no hashtags. Please regenerate.');
    const result = {
      hashtags: hashtags.slice(0, input.count),
      tips: asArrayOfStrings(json.tips).slice(0, 4),
      meta: { niche: input.niche, topic: input.topic, platform: input.platform },
    };
    const generationId = newId('gen');
    await db.run(
      `INSERT INTO generations (id, user_id, kind, provider, model, prompt, result, tokens_in, tokens_out, created_at)
       VALUES (?, ?, 'hashtags', 'openai', ?, ?, ?, ?, ?, ?)`,
      [generationId, req.user.id, completion.model, userPrompt, JSON.stringify(result), completion.tokensIn, completion.tokensOut, nowIso()],
    );
    await logUsage({
      userId: req.user.id,
      action: 'caption',
      model: completion.model,
      tokensIn: completion.tokensIn,
      tokensOut: completion.tokensOut,
      meta: { tool: 'hashtags', niche: input.niche },
    });
    res.json({ generationId, result, usage: await getUsageSummary(req.user.id) });
  } catch (error) {
    if (error instanceof ApiError) await recordFailure(req, 'caption', null, { tool: 'hashtags' }, error);
    throw error;
  }
});

// ---------------- Poster background generation ----------------
const posterSchema = z.object({
  brandKitId: z.string().max(80).optional().nullable(),
  businessName: z.string().max(120).optional().default(''),
  productName: z.string().max(160).optional().default(''),
  description: z.string().max(1200).optional().default(''),
  price: z.string().max(40).optional().default(''),
  headline: z.string().max(200).optional().default(''),
  cta: z.string().max(80).optional().default(''),
  colors: z
    .object({ primary: hexColor.optional(), secondary: hexColor.optional(), accent: hexColor.optional(), background: hexColor.optional(), text: hexColor.optional() })
    .optional()
    .default({}),
  format: z.enum(POSTER_FORMATS).optional().default('square'),
  style: z.enum(POSTER_STYLES).optional().default('Modern'),
  productImage: z.union([imageSource, z.literal(''), z.null()]).optional().nullable(),
  logoUrl: z.union([imageSource, z.literal(''), z.null()]).optional().nullable(),
  variations: z.coerce.number().int().min(1).max(4).optional().default(1),
});

function buildPosterPrompt({ style, format, description, productName, businessName, colors, hasProductImage, variationIndex }) {
  const art = STYLE_ART_DIRECTION[style] || STYLE_ART_DIRECTION.Modern;
  const spec = FORMAT_SPECS[format] || FORMAT_SPECS.square;
  const subject = description || productName || businessName || 'a signature brand promotion';
  const subjectLine = productName
    ? `Hero subject: ${productName}${businessName ? ` by ${businessName}` : ''} — ${subject}.`
    : `Hero subject: ${subject}${businessName ? ` for ${businessName}` : ''}.`;
  const layoutArea = format === 'story' ? 'upper and lower thirds' : format === 'landscape' || format === 'banner' ? 'left third' : 'top third';
  const parts = [
    `Create a premium ${style.toLowerCase()} ${spec.label} social media advertisement background artwork.`,
    subjectLine,
    `Art direction: ${art}.`,
    `Color story: primary ${colors.primary}, secondary ${colors.secondary}, accent ${colors.accent}, mood anchored around ${colors.background}.`,
    `Composition: professional advertising photography quality, rich depth of field, cinematic lighting, crisp detail, generous clean negative space in the ${layoutArea} where typography will be placed later.`,
    hasProductImage
      ? 'Do not render the product itself or any fake packaging; create an atmospheric background scene the product photo can sit on.'
      : 'Present the hero subject as a stylish, realistic, magazine-quality still life or scene, not a flat graphic.',
    'STRICT RULE: No text, no letters, no words, no numbers, no logos, no watermarks, no UI elements anywhere in the image. Pure imagery only.',
    VARIATION_ANGLES[variationIndex] || '',
  ];
  return parts.filter(Boolean).join('\n');
}

router.post('/poster', posterLimiter, async (req, res) => {
  const input = validate(posterSchema, req.body || {});
  const { plan } = await enforceUsage(req, { feature: 'poster', usageKey: 'posters', actionLabel: 'AI poster generation' });
  if (!plan.limits.premiumStyles && !BASIC_STYLES.includes(input.style)) {
    throw new ApiError(
      403,
      'PLAN_UPGRADE',
      `The ${input.style} style is a premium design style available on Pro and Agency plans. ${BASIC_STYLES.join(', ')} are included in Free, or upgrade to unlock all ${POSTER_STYLES.length} styles.`,
    );
  }
  const maxVariations = Math.max(1, Number(plan.limits.imageVariations) || 1);
  if (input.variations > maxVariations) {
    throw new ApiError(
      403,
      'PLAN_UPGRADE',
      `Your ${planDisplay(plan)} plan generates ${maxVariations} variation${maxVariations === 1 ? '' : 's'} per poster. Upgrade to generate up to 4 at once.`,
    );
  }
  let brandKit = null;
  if (input.brandKitId) {
    brandKit = await db.get('SELECT * FROM brand_kits WHERE id = ? AND user_id = ?', [input.brandKitId, req.user.id]);
  }
  if (!brandKit && input.colors && Object.keys(input.colors).length === 0) {
    brandKit = await db.get('SELECT * FROM brand_kits WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC LIMIT 1', [req.user.id]);
  }
  const kitColors = brandKit ? { ...{ primary: '#4f7cff', secondary: '#8b5cf6', accent: '#22d3ee', background: '#0b0b0f', text: '#ffffff' }, ...parseJson(brandKit.colors, {}) } : null;
  const colors = {
    primary: input.colors?.primary || kitColors?.primary || '#4f7cff',
    secondary: input.colors?.secondary || kitColors?.secondary || '#8b5cf6',
    accent: input.colors?.accent || kitColors?.accent || '#22d3ee',
    background: input.colors?.background || kitColors?.background || '#0b0b0f',
    text: input.colors?.text || kitColors?.text || '#ffffff',
  };
  const businessName = input.businessName || brandKit?.business_name || '';
  const logoUrl = input.logoUrl || brandKit?.logo_url || '';
  const spec = FORMAT_SPECS[input.format] || FORMAT_SPECS.square;
  const hasProductImage = Boolean(input.productImage);
  const prompts = [];
  const backgrounds = [];
  try {
    for (let i = 0; i < input.variations; i++) {
      const prompt = buildPosterPrompt({
        style: input.style,
        format: input.format,
        description: input.description,
        productName: input.productName,
        businessName,
        colors,
        hasProductImage,
        variationIndex: i,
      });
      prompts.push(prompt);
      const image = await generateImage({ prompt, size: spec.size });
      backgrounds.push({ dataUrl: image.dataUrl, prompt, revisedPrompt: image.revisedPrompt });
    }
    const result = {
      backgrounds,
      prompt: prompts[0],
      format: input.format,
      size: spec.size,
      style: input.style,
      palette: colors,
      variations: input.variations,
      meta: {
        businessName,
        productName: input.productName,
        headline: input.headline,
        price: input.price,
        cta: input.cta,
        brandKitId: brandKit?.id || null,
        provider: 'openai',
      },
    };
    const generationId = newId('gen');
    const imageModel = 'gpt-image';
    await db.run(
      `INSERT INTO generations (id, user_id, project_id, kind, provider, model, prompt, result, image_url, created_at)
       VALUES (?, ?, NULL, 'poster', 'openai', ?, ?, ?, ?, ?)`,
      [generationId, req.user.id, 'image-model', prompts[0], JSON.stringify(result), backgrounds[0]?.dataUrl || null, nowIso()],
    );
    await logUsage({ userId: req.user.id, action: 'poster', model: 'image', meta: { style: input.style, format: input.format, variations: input.variations } });
    res.json({ generationId, result, usage: await getUsageSummary(req.user.id) });
  } catch (error) {
    await recordFailure(req, 'poster', null, { style: input.style, format: input.format }, error);
    throw error;
  }
});

// ---------------- AI Marketing Assistant ----------------
const assistantSchema = z.object({
  conversationId: z.string().max(80).optional().nullable(),
  brandKitId: z.string().max(80).optional().nullable(),
  message: z.string().min(1, 'Write a message first').max(4000, 'Message is too long'),
});

const toMessage = (row) => ({ id: row.id, role: row.role, content: row.content, createdAt: row.created_at });
const toConversation = (row) => ({
  id: row.id,
  title: row.title,
  brandKitId: row.brand_kit_id || null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

function brandContextText(kit) {
  if (!kit) return 'No brand kit selected. Use general best practices and ask for brand details when essential.';
  const colors = parseJson(kit.colors, {});
  const contact = parseJson(kit.contact, {});
  const fonts = parseJson(kit.fonts, {});
  const lines = [
    `Brand name: ${kit.business_name || kit.name}`,
    kit.slogan ? `Slogan: ${kit.slogan}` : null,
    `Brand colors: primary ${colors.primary || 'unspecified'}, secondary ${colors.secondary || 'unspecified'}, accent ${colors.accent || 'unspecified'}`,
    `Brand fonts: ${fonts.heading || 'Inter'} headings, ${fonts.body || 'Inter'} body`,
    contact.email ? `Contact email: ${contact.email}` : null,
    contact.phone ? `Phone: ${contact.phone}` : null,
    contact.website ? `Website: ${contact.website}` : null,
    contact.address ? `Address: ${contact.address}` : null,
    contact.social ? `Social: ${contact.social}` : null,
  ];
  return lines.filter(Boolean).join('\n');
}

router.get('/conversations', async (req, res) => {
  const rows = await db.all('SELECT * FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100', [req.user.id]);
  res.json({ conversations: rows.map(toConversation) });
});

router.get('/conversations/:id', async (req, res) => {
  const conv = await db.get('SELECT * FROM conversations WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!conv) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  const messages = await db.all('SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC', [conv.id, req.user.id]);
  res.json({ conversation: toConversation(conv), messages: messages.map(toMessage) });
});

router.put('/conversations/:id', async (req, res) => {
  const input = validate(
    z.object({ brandKitId: z.string().max(80).optional().nullable(), title: z.string().max(120).optional() }),
    req.body || {},
  );
  const conv = await db.get('SELECT * FROM conversations WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!conv) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  if (input.brandKitId) {
    const kit = await db.get('SELECT id FROM brand_kits WHERE id = ? AND user_id = ?', [input.brandKitId, req.user.id]);
    if (!kit) throw new ApiError(400, 'VALIDATION_ERROR', 'Brand kit not found.');
  }
  await db.run('UPDATE conversations SET brand_kit_id = ?, title = ?, updated_at = ? WHERE id = ? AND user_id = ?', [
    input.brandKitId !== undefined ? input.brandKitId || null : conv.brand_kit_id,
    input.title?.trim() || conv.title,
    nowIso(),
    conv.id,
    req.user.id,
  ]);
  const updated = await db.get('SELECT * FROM conversations WHERE id = ?', [conv.id]);
  res.json({ conversation: toConversation(updated) });
});

router.delete('/conversations/:id', async (req, res) => {
  const conv = await db.get('SELECT id FROM conversations WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!conv) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  await db.run('DELETE FROM messages WHERE conversation_id = ? AND user_id = ?', [conv.id, req.user.id]);
  await db.run('DELETE FROM conversations WHERE id = ? AND user_id = ?', [conv.id, req.user.id]);
  res.json({ ok: true });
});

router.post('/assistant', assistantLimiter, async (req, res) => {
  const input = validate(assistantSchema, req.body || {});
  const { plan } = await enforceUsage(req, { feature: 'assistant', usageKey: 'assistant', actionLabel: 'The AI Marketing Assistant' });

  let conversation = null;
  if (input.conversationId) {
    conversation = await db.get('SELECT * FROM conversations WHERE id = ? AND user_id = ?', [input.conversationId, req.user.id]);
    if (!conversation) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  } else {
    const id = newId('cnv');
    const now = nowIso();
    await db.run('INSERT INTO conversations (id, user_id, brand_kit_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [
      id,
      req.user.id,
      input.brandKitId || null,
      input.message.trim().slice(0, 60) || 'New conversation',
      now,
      now,
    ]);
    conversation = await db.get('SELECT * FROM conversations WHERE id = ?', [id]);
  }

  if (input.brandKitId && input.brandKitId !== conversation.brand_kit_id) {
    const kit = await db.get('SELECT id FROM brand_kits WHERE id = ? AND user_id = ?', [input.brandKitId, req.user.id]);
    if (kit) {
      await db.run('UPDATE conversations SET brand_kit_id = ? WHERE id = ?', [input.brandKitId, conversation.id]);
      conversation = { ...conversation, brand_kit_id: input.brandKitId };
    }
  }

  const kitId = conversation.brand_kit_id;
  let brandKit = kitId ? await db.get('SELECT * FROM brand_kits WHERE id = ? AND user_id = ?', [kitId, req.user.id]) : null;
  if (!brandKit) {
    brandKit = await db.get('SELECT * FROM brand_kits WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC LIMIT 1', [req.user.id]);
  }

  const now = nowIso();
  const userMessageId = newId('msg');
  await db.run('INSERT INTO messages (id, conversation_id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    userMessageId,
    conversation.id,
    req.user.id,
    'user',
    input.message.trim(),
    now,
  ]);

  const historyRows = await db.all(
    'SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 16',
    [conversation.id, req.user.id],
  );
  const history = historyRows.reverse();

  const system = `You are Postly AI's AI Marketing Assistant — a sharp, practical social media strategist and copywriter for small businesses, creators and agencies.
${brandKit ? `You are working inside the brand context below and must tailor every answer to it.\n${brandContextText(brandKit)}` : 'No brand kit is configured yet; give generally applicable advice and note when brand specifics would sharpen the answer.'}
Workspace plan: ${planDisplay(plan)}.
How to answer:
- Be specific, actionable and concise. Use short headings and bullet lists where they help.
- When asked for ideas, campaigns, scripts, Reel concepts, weekly plans or ad creatives, produce ready-to-use copy with concrete hooks, captions, CTAs, hashtags and posting cadence where relevant.
- Format with light markdown (##, **bold**, bullet lists). Never invent fake analytics numbers or claim work was published.
- Ask a focused follow-up question only when the request is truly ambiguous; otherwise deliver a strong first draft.`;

  const messages = [
    { role: 'system', content: system },
    ...history.map((row) => ({ role: row.role === 'assistant' ? 'assistant' : 'user', content: row.content })),
  ];

  try {
    const completion = await chatCompletion({ messages, temperature: 0.8, maxTokens: 1800 });
    const assistantMessageId = newId('msg');
    const repliedAt = nowIso();
    await db.run('INSERT INTO messages (id, conversation_id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
      assistantMessageId,
      conversation.id,
      req.user.id,
      'assistant',
      completion.text.trim(),
      repliedAt,
    ]);
    const title = conversation.title && conversation.title !== 'New conversation' ? conversation.title : input.message.trim().slice(0, 60);
    await db.run('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?', [title, repliedAt, conversation.id]);
    await logUsage({
      userId: req.user.id,
      action: 'assistant',
      model: completion.model,
      tokensIn: completion.tokensIn,
      tokensOut: completion.tokensOut,
      meta: { conversationId: conversation.id, brandKitId: brandKit?.id || null },
    });
    res.json({
      conversationId: conversation.id,
      conversation: { ...toConversation(conversation), title, updatedAt: repliedAt },
      message: { id: assistantMessageId, role: 'assistant', content: completion.text.trim(), createdAt: repliedAt },
      usage: await getUsageSummary(req.user.id),
    });
  } catch (error) {
    if (error instanceof ApiError) await recordFailure(req, 'assistant', null, { conversationId: conversation.id }, error);
    throw error;
  }
});

// ---------------- Capabilities status (for UI gating) ----------------
router.get('/status', async (req, res) => {
  const { plan } = await getPlanForUser(req.user.id);
  res.json({
    aiConfigured: aiConfigured(),
    featureFlags: await getFeatureFlags(),
    planLimits: plan.limits,
    styles: POSTER_STYLES,
    basicStyles: BASIC_STYLES,
    formats: POSTER_FORMATS,
    platforms: PLATFORMS,
    tones: ALL_TONES,
    basicTones: BASIC_TONES,
    objectives: OBJECTIVES,
  });
});

export default router;
