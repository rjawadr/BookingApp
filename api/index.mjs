// server/app.ts
import compression from "compression";
import cookieParser from "cookie-parser";
import express from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";

// server/modules/auth/auth.routes.ts
import crypto2 from "node:crypto";
import { Router } from "express";

// shared/contracts.ts
import { z } from "zod";
var ROLES = ["booker", "dispatcher", "admin"];
var PAYMENT_METHODS = ["cash_on_delivery", "prepaid"];
var SERVER_ORDER_STATUSES = [
  "submitted",
  "confirmed",
  "dispatched",
  "delivered",
  "failed_delivery",
  "cancelled"
];
var ALLOWED_STATUS_TRANSITIONS = {
  submitted: ["confirmed", "cancelled"],
  confirmed: ["dispatched", "cancelled"],
  dispatched: ["delivered", "failed_delivery", "cancelled"],
  failed_delivery: ["dispatched", "cancelled"],
  delivered: [],
  cancelled: []
};
var ROLE_PERMISSIONS = {
  booker: ["order:create", "order:edit_submitted", "order:view_own", "order:see_prices", "order:cancel_submitted"],
  dispatcher: ["order:view_assigned", "order:deliver_or_fail"],
  admin: [
    "order:create",
    "order:edit_submitted",
    "order:edit_after_confirmed",
    "order:view_own",
    "order:view_all",
    "order:view_assigned",
    "order:see_prices",
    "order:confirm",
    "order:assign",
    "order:deliver_or_fail",
    "order:cancel_submitted",
    "order:cancel_any",
    "reports:view",
    "users:manage",
    "audit:view"
  ]
};
function hasPermission(role, action) {
  return ROLE_PERMISSIONS[role]?.includes(action) ?? false;
}
function canChangeOrderStatus(role, from, to, assignedDispatcher = false, isOwner = false) {
  if (!ALLOWED_STATUS_TRANSITIONS[from]?.includes(to)) return false;
  if (role === "admin") return true;
  if (role === "booker") {
    return isOwner && from === "submitted" && to === "cancelled";
  }
  if (role === "dispatcher") {
    return assignedDispatcher && from === "dispatched" && (to === "delivered" || to === "failed_delivery");
  }
  return false;
}
function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function formatPKR(value) {
  const rounded = roundMoney(value);
  const hasDecimals = Math.abs(rounded % 1) > 1e-3;
  return `Rs. ${rounded.toLocaleString("en-PK", {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2
  })}`;
}
function isRateWithinLimit(rate, listPrice, delta) {
  if (!Number.isFinite(rate) || rate <= 0) return false;
  return roundMoney(Math.abs(rate - listPrice)) <= roundMoney(delta);
}
var loginSchema = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(4).max(128)
});
var itemInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  sku: z.string().trim().min(2).max(40),
  barcode: z.string().trim().max(64).optional().nullable().transform((v) => v && v.length > 0 ? v : null),
  packLabel: z.string().trim().min(1).max(60),
  listPrice: z.number().positive().max(1e6),
  active: z.boolean().default(true)
});
var orderLineInputSchema = z.object({
  itemId: z.string().uuid(),
  qty: z.number().int().min(1).max(1e4),
  rate: z.number().positive().max(1e6)
});
function optionalText(max) {
  return z.string().trim().max(max).optional().nullable().transform((v) => v === void 0 ? void 0 : v && v.length > 0 ? v : null);
}
var createOrderSchema = z.object({
  id: z.string().uuid(),
  customerName: optionalText(120),
  deliveryDate: z.string().datetime().optional().nullable(),
  paymentMethod: z.enum(PAYMENT_METHODS).default("cash_on_delivery"),
  remarks: optionalText(500),
  deliveryAddress: optionalText(300),
  contactPhone: optionalText(40),
  deliveryNotes: optionalText(500),
  clientCreatedAt: z.string().datetime(),
  lines: z.array(orderLineInputSchema).min(1).max(200)
});
var updateOrderSchema = z.object({
  customerName: optionalText(120),
  deliveryDate: z.string().datetime().optional().nullable(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  remarks: optionalText(500),
  deliveryAddress: optionalText(300),
  contactPhone: optionalText(40),
  deliveryNotes: optionalText(500),
  codAmount: z.number().min(0).max(1e6).optional().nullable(),
  lines: z.array(orderLineInputSchema).min(1).max(200).optional(),
  expectedVersion: z.number().int().positive().optional(),
  expectedUpdatedAt: z.string().datetime().optional()
});
var assignDispatcherSchema = z.object({
  dispatcherId: z.string().uuid().nullable(),
  expectedVersion: z.number().int().positive().optional()
});
var updateOrderStatusSchema = z.object({
  status: z.enum(SERVER_ORDER_STATUSES),
  note: z.string().trim().max(240).optional(),
  deliveryPhoto: z.string().max(6e5).optional().nullable(),
  expectedVersion: z.number().int().positive().optional()
});
var createUserSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120).optional().nullable().or(z.literal("")).transform((v) => v && v.length > 0 ? v : null),
  role: z.enum(ROLES),
  active: z.boolean().default(true)
});
var updateUserSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().email().max(120).optional().nullable().or(z.literal("")).transform((v) => v === void 0 ? void 0 : v && v.length > 0 ? v : null),
  role: z.enum(ROLES).optional(),
  active: z.boolean().optional(),
  password: z.string().min(6).max(128).optional()
});
var updateSettingsSchema = z.object({
  rateLimitDelta: z.number().min(0).max(500),
  orderPrefix: z.string().trim().min(1).max(6).regex(/^[A-Z0-9]+$/),
  cutoffTime: z.string().regex(/^\d{2}:\d{2}$/)
});
var pushSubscribeSchema = z.object({
  endpoint: z.string().url().max(2e3),
  keys: z.object({
    p256dh: z.string().min(10).max(500),
    auth: z.string().min(6).max(200)
  })
});

// server/lib/prisma.ts
import { PrismaClient } from "@prisma/client";
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "file:./dev.db";
}
var globalForPrisma = globalThis;
function createPrismaClient() {
  if (globalForPrisma.prisma) return globalForPrisma.prisma;
  try {
    const client = new PrismaClient({
      log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"]
    });
    if (process.env.NODE_ENV !== "production") {
      globalForPrisma.prisma = client;
    }
    return client;
  } catch (err) {
    console.warn("[AI Studio] Database not connected \u2014 using mock", err);
    const noOp = {
      findMany: async () => [],
      findFirst: async () => null,
      findUnique: async () => null,
      create: async (d) => d?.data ?? {},
      update: async (d) => d?.data ?? {},
      upsert: async (d) => d?.create ?? {},
      delete: async () => ({}),
      deleteMany: async () => ({ count: 0 }),
      updateMany: async () => ({ count: 0 }),
      count: async () => 0,
      groupBy: async () => []
    };
    return new Proxy({}, {
      get: (_, prop) => prop === "$transaction" ? async (fn) => typeof fn === "function" ? fn(prisma) : [] : noOp
    });
  }
}
var prisma = createPrismaClient();

// server/lib/audit.ts
async function writeAuditLog(params) {
  await prisma.auditLog.create({
    data: {
      actorId: params.actorId,
      action: params.action,
      entity: params.entity,
      entityId: params.entityId,
      diff: JSON.stringify(params.diff)
    }
  });
}

// server/lib/auth.ts
import crypto from "node:crypto";
import argon2 from "argon2";
import jwt from "jsonwebtoken";
var ACCESS_TTL_SECONDS = 15 * 60;
var REFRESH_TTL_DAYS = 30;
var REFRESH_COOKIE_NAME = "gf_refresh";
var AUTH_CACHE_TTL_MS = 6e4;
var authUserCache = /* @__PURE__ */ new Map();
function accessSecret() {
  return process.env.JWT_ACCESS_SECRET || "greenfood-dev-access-secret-do-not-use-in-prod-32chars";
}
function refreshSecret() {
  return process.env.JWT_REFRESH_SECRET || "greenfood-dev-refresh-secret-do-not-use-in-prod-32chars";
}
async function hashPassword(plain) {
  return argon2.hash(plain, { type: argon2.argon2id });
}
async function verifyPassword(hash, plain) {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}
function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
function signAccessToken(user) {
  const expiresAt = Date.now() + ACCESS_TTL_SECONDS * 1e3;
  const token = jwt.sign(
    { sub: user.id, username: user.username, name: user.name, role: user.role },
    accessSecret(),
    { expiresIn: ACCESS_TTL_SECONDS }
  );
  return { token, expiresAt };
}
function signRefreshToken(userId, tokenId) {
  const expiresAt = new Date(Date.now() + REFRESH_TTL_DAYS * 24 * 60 * 60 * 1e3);
  const token = jwt.sign({ sub: userId, jti: tokenId }, refreshSecret(), {
    expiresIn: `${REFRESH_TTL_DAYS}d`
  });
  return { token, expiresAt };
}
function verifyRefreshToken(token) {
  const decoded = jwt.verify(token, refreshSecret());
  if (typeof decoded !== "object" || !decoded || !decoded.sub || !decoded.jti) {
    throw new Error("Invalid refresh token");
  }
  return { sub: String(decoded.sub), jti: String(decoded.jti) };
}
function setRefreshCookie(res, req, token, expiresAt) {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isHttps ? "none" : "lax",
    secure: isHttps,
    path: "/api/auth",
    expires: expiresAt
  });
}
function clearRefreshCookie(res, req) {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: isHttps ? "none" : "lax",
    secure: isHttps,
    path: "/api/auth"
  });
}
async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const token = header.slice("Bearer ".length).trim();
  try {
    const payload = jwt.verify(token, accessSecret());
    const userId = String(payload.sub || "");
    const now = Date.now();
    const cached = authUserCache.get(userId);
    let user = null;
    if (cached && cached.expiresAt > now) {
      user = cached.user;
    } else {
      const dbUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, username: true, name: true, role: true, active: true }
      });
      if (dbUser) {
        user = {
          id: dbUser.id,
          username: dbUser.username,
          name: dbUser.name,
          role: dbUser.role,
          active: dbUser.active
        };
        authUserCache.set(userId, { user, expiresAt: now + AUTH_CACHE_TTL_MS });
      }
    }
    if (!user || !user.active) {
      res.status(401).json({ error: "Session no longer valid" });
      return;
    }
    req.user = {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role
    };
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }
    next();
  };
}

// server/modules/auth/auth.routes.ts
var authRouter = Router();
var loginAttempts = /* @__PURE__ */ new Map();
var MAX_ATTEMPTS = 5;
var WINDOW_MS = 15 * 60 * 1e3;
function getRateKeys(username, ip) {
  const normUser = username.toLowerCase();
  return [`u:${normUser}`, `ip:${ip}`, `ui:${normUser}:${ip}`];
}
function isRateLimited(keys, now) {
  for (const key of keys) {
    const entry = loginAttempts.get(key);
    if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) return true;
  }
  return false;
}
function recordFailedAttempt(keys, now) {
  for (const key of keys) {
    const entry = loginAttempts.get(key);
    if (!entry || entry.resetAt <= now) {
      loginAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    } else {
      entry.count += 1;
    }
  }
}
function clearAttempts(keys) {
  for (const key of keys) loginAttempts.delete(key);
}
authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid username or password" });
    return;
  }
  const { username, password } = parsed.data;
  const ip = req.ip || "unknown";
  const keys = getRateKeys(username, ip);
  const now = Date.now();
  if (isRateLimited(keys, now)) {
    res.status(429).json({ error: "Too many login attempts. Please wait 15 minutes." });
    return;
  }
  const user = await prisma.user.findUnique({ where: { username } });
  if (!user || !user.active || !await verifyPassword(user.passwordHash, password)) {
    recordFailedAttempt(keys, now);
    res.status(401).json({ error: "Invalid username or password" });
    return;
  }
  clearAttempts(keys);
  const authUser = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role
  };
  const tokenId = crypto2.randomUUID();
  const refresh = signRefreshToken(user.id, tokenId);
  await prisma.refreshToken.create({
    data: {
      id: tokenId,
      userId: user.id,
      tokenHash: hashToken(refresh.token),
      userAgent: req.get("user-agent")?.slice(0, 200) || null,
      expiresAt: refresh.expiresAt
    }
  });
  await writeAuditLog({
    actorId: user.id,
    action: "USER_LOGIN",
    entity: "User",
    entityId: user.id,
    diff: { username: user.username, role: user.role }
  });
  setRefreshCookie(res, req, refresh.token, refresh.expiresAt);
  const access = signAccessToken(authUser);
  res.json({
    accessToken: access.token,
    expiresAt: access.expiresAt,
    user: { ...authUser, email: user.email, active: user.active }
  });
});
authRouter.post("/refresh", async (req, res) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (!rawToken) {
    res.status(401).json({ error: "Refresh token missing" });
    return;
  }
  try {
    const { sub, jti } = verifyRefreshToken(rawToken);
    const existing = await prisma.refreshToken.findUnique({
      where: { id: jti },
      include: { user: true }
    });
    if (!existing || existing.userId !== sub || existing.tokenHash !== hashToken(rawToken) || existing.revokedAt !== null || existing.expiresAt <= /* @__PURE__ */ new Date() || !existing.user.active) {
      clearRefreshCookie(res, req);
      res.status(401).json({ error: "Session expired. Please log in again." });
      return;
    }
    const newId = crypto2.randomUUID();
    const nextRefresh = signRefreshToken(existing.userId, newId);
    await prisma.$transaction([
      prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: /* @__PURE__ */ new Date() }
      }),
      prisma.refreshToken.create({
        data: {
          id: newId,
          userId: existing.userId,
          tokenHash: hashToken(nextRefresh.token),
          userAgent: req.get("user-agent")?.slice(0, 200) || existing.userAgent,
          expiresAt: nextRefresh.expiresAt
        }
      })
    ]);
    const authUser = {
      id: existing.user.id,
      username: existing.user.username,
      name: existing.user.name,
      role: existing.user.role
    };
    setRefreshCookie(res, req, nextRefresh.token, nextRefresh.expiresAt);
    const access = signAccessToken(authUser);
    res.json({
      accessToken: access.token,
      expiresAt: access.expiresAt,
      user: { ...authUser, email: existing.user.email, active: existing.user.active }
    });
  } catch {
    clearRefreshCookie(res, req);
    res.status(401).json({ error: "Invalid refresh token" });
  }
});
authRouter.post("/logout", async (req, res) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (rawToken) {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(rawToken), revokedAt: null },
      data: { revokedAt: /* @__PURE__ */ new Date() }
    }).catch(() => void 0);
  }
  clearRefreshCookie(res, req);
  res.json({ ok: true });
});
authRouter.get("/me", requireAuth, async (req, res) => {
  const [userRecord, devices] = await Promise.all([
    prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, username: true, name: true, email: true, role: true, active: true }
    }),
    prisma.refreshToken.findMany({
      where: {
        userId: req.user.id,
        revokedAt: null,
        expiresAt: { gt: /* @__PURE__ */ new Date() }
      },
      select: { id: true, userAgent: true, createdAt: true, expiresAt: true },
      orderBy: { createdAt: "desc" }
    })
  ]);
  res.json({ user: userRecord ?? { ...req.user, email: null, active: true }, devices });
});
authRouter.delete("/devices/:tokenId", requireAuth, async (req, res) => {
  const token = await prisma.refreshToken.findUnique({
    where: { id: String(req.params.tokenId) }
  });
  if (!token) {
    res.status(404).json({ error: "Device session not found" });
    return;
  }
  if (token.userId !== req.user.id && req.user.role !== "admin") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  await prisma.refreshToken.update({
    where: { id: token.id },
    data: { revokedAt: /* @__PURE__ */ new Date() }
  });
  res.json({ ok: true });
});

// server/modules/items/items.routes.ts
import { Router as Router2 } from "express";

// server/lib/settings.ts
var DEFAULT_SETTINGS = {
  rateLimitDelta: 20,
  orderPrefix: "GF",
  cutoffTime: "18:00"
};
async function getSettings() {
  const rows = await prisma.setting.findMany();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawDelta = Number(map.get("rate_limit_delta"));
  return {
    rateLimitDelta: Number.isFinite(rawDelta) && rawDelta >= 0 ? rawDelta : DEFAULT_SETTINGS.rateLimitDelta,
    orderPrefix: map.get("order_prefix") || DEFAULT_SETTINGS.orderPrefix,
    cutoffTime: map.get("cutoff_time") || DEFAULT_SETTINGS.cutoffTime
  };
}

// server/modules/items/items.routes.ts
var itemsRouter = Router2();
itemsRouter.get("/catalog", requireAuth, async (_req, res) => {
  const [items, settings] = await Promise.all([
    prisma.item.findMany({
      where: { active: true },
      orderBy: { name: "asc" }
    }),
    getSettings()
  ]);
  res.json({
    items: items.map((i) => ({ ...i, updatedAt: i.updatedAt.toISOString() })),
    settings
  });
});
itemsRouter.get("/items", requireAuth, requireRole("admin"), async (_req, res) => {
  const items = await prisma.item.findMany({ orderBy: { name: "asc" } });
  res.json({
    items: items.map((i) => ({ ...i, updatedAt: i.updatedAt.toISOString() }))
  });
});
itemsRouter.post("/items", requireAuth, requireRole("admin"), async (req, res) => {
  const parsed = itemInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid item data" });
    return;
  }
  try {
    const created = await prisma.item.create({ data: parsed.data });
    await writeAuditLog({
      actorId: req.user.id,
      action: "ITEM_CREATED",
      entity: "Item",
      entityId: created.id,
      diff: parsed.data
    });
    res.status(201).json({ item: { ...created, updatedAt: created.updatedAt.toISOString() } });
  } catch (err) {
    if (typeof err === "object" && err && "code" in err && err.code === "P2002") {
      res.status(409).json({ error: "SKU or barcode already exists" });
      return;
    }
    throw err;
  }
});
itemsRouter.patch("/items/:id", requireAuth, requireRole("admin"), async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.item.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: "Item not found" });
    return;
  }
  const parsed = itemInputSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid item update" });
    return;
  }
  try {
    const updated = await prisma.item.update({
      where: { id },
      data: parsed.data
    });
    await writeAuditLog({
      actorId: req.user.id,
      action: "ITEM_UPDATED",
      entity: "Item",
      entityId: id,
      diff: {
        before: {
          name: existing.name,
          sku: existing.sku,
          barcode: existing.barcode,
          packLabel: existing.packLabel,
          listPrice: existing.listPrice,
          active: existing.active
        },
        after: parsed.data
      }
    });
    res.json({ item: { ...updated, updatedAt: updated.updatedAt.toISOString() } });
  } catch (err) {
    if (typeof err === "object" && err && "code" in err && err.code === "P2002") {
      res.status(409).json({ error: "SKU or barcode already exists" });
      return;
    }
    throw err;
  }
});

// server/modules/notifications/notifications.routes.ts
import { Router as Router3 } from "express";
var notificationsRouter = Router3();
notificationsRouter.use(requireAuth);
notificationsRouter.get("/", async (req, res) => {
  const [rows, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: "desc" },
      take: 50
    }),
    prisma.notification.count({
      where: { userId: req.user.id, readAt: null }
    })
  ]);
  res.json({
    notifications: rows.map((n) => ({
      id: n.id,
      userId: n.userId,
      title: n.title,
      body: n.body,
      url: n.url,
      orderId: n.orderId,
      readAt: n.readAt ? n.readAt.toISOString() : null,
      createdAt: n.createdAt.toISOString()
    })),
    unreadCount
  });
});
notificationsRouter.post("/read-all", async (req, res) => {
  const result = await prisma.notification.updateMany({
    where: { userId: req.user.id, readAt: null },
    data: { readAt: /* @__PURE__ */ new Date() }
  });
  res.json({ ok: true, count: result.count });
});
notificationsRouter.post("/:id/read", async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.notification.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: "Notification not found" });
    return;
  }
  if (existing.userId !== req.user.id) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const updated = await prisma.notification.update({
    where: { id },
    data: { readAt: existing.readAt ?? /* @__PURE__ */ new Date() }
  });
  res.json({
    notification: {
      id: updated.id,
      userId: updated.userId,
      title: updated.title,
      body: updated.body,
      url: updated.url,
      orderId: updated.orderId,
      readAt: updated.readAt ? updated.readAt.toISOString() : null,
      createdAt: updated.createdAt.toISOString()
    }
  });
});

// server/modules/orders/orders.routes.ts
import { Router as Router4 } from "express";

// shared/audit.ts
function asDict(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value;
}
function parseDiff(diff) {
  let parsed = diff;
  if (typeof diff === "string") {
    try {
      parsed = JSON.parse(diff);
    } catch {
      return null;
    }
  }
  return asDict(parsed);
}
function text(value) {
  if (typeof value === "string") return value.length > 0 ? value : null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}
function titleCase(value) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}
function statusLabel(value) {
  return value.split("_").filter(Boolean).map(titleCase).join(" ");
}
function changeSummary(change) {
  if (change.before !== null) {
    return `${change.label}: ${change.before} \u2192 ${change.after ?? "\u2014"}`;
  }
  return `${change.label}: ${change.after ?? "\u2014"}`;
}
function summarizeAudit(action, diff) {
  const data = parseDiff(diff);
  if (!data) return "";
  switch (action) {
    case "ORDER_CREATED": {
      const orderNo = text(data.orderNo);
      const total = text(data.grandTotal);
      const customer = text(data.customerName);
      return [orderNo, customer, total ? `Rs. ${total}` : ""].filter(Boolean).join(" \xB7 ");
    }
    case "ORDER_STATUS_CHANGED": {
      const from = text(data.from);
      const to = text(data.to);
      const note = text(data.note);
      return [from && to ? `${statusLabel(from)} \u2192 ${statusLabel(to)}` : "", note].filter(Boolean).join(" \xB7 ");
    }
    case "ORDER_DISPATCHER_ASSIGNED": {
      const after = asDict(data.after);
      const name = after ? text(after.dispatcherName) : null;
      return name ? `Assigned to ${name}` : "Dispatcher removed";
    }
    case "ORDER_UPDATED": {
      const before = asDict(data.before);
      const after = asDict(data.after);
      if (!before || !after) return "";
      return objectChanges(before, after, [
        "customerName",
        "deliveryDate",
        "paymentMethod",
        "remarks",
        "deliveryAddress",
        "contactPhone",
        "deliveryNotes",
        "codAmount",
        "grandTotal"
      ]).map(changeSummary).join(" \xB7 ");
    }
    case "DEVICES_REVOKED":
      return `${text(data.revokedCount) ?? "0"} phone(s) signed out`;
    case "USER_LOGIN": {
      const username = text(data.username);
      const role = text(data.role);
      return [username, role ? `(${titleCase(role)})` : ""].filter(Boolean).join(" ");
    }
    case "USER_CREATED": {
      const username = text(data.username);
      const role = text(data.role);
      const active = data.active === false ? "inactive" : null;
      return [username, role ? `(${titleCase(role)})` : "", active].filter(Boolean).join(" ");
    }
    case "USER_UPDATED": {
      const before = asDict(data.before);
      const after = asDict(data.after);
      if (!before || !after) return "";
      const parts = objectChanges(before, after, ["name", "role", "active"]).map(changeSummary);
      if (after.passwordReset) parts.push("Password: Reset");
      return parts.join(" \xB7 ");
    }
    case "SETTINGS_UPDATED": {
      const after = asDict(data.after);
      if (!after) return "";
      return [
        `Rate \xB1Rs.${text(after.rateLimitDelta) ?? "\u2014"}`,
        `Prefix ${text(after.orderPrefix) ?? "\u2014"}`,
        `Cutoff ${text(after.cutoffTime) ?? "\u2014"}`
      ].join(" \xB7 ");
    }
    case "ITEM_CREATED": {
      const name = text(data.name);
      const sku = text(data.sku);
      const price = text(data.listPrice);
      return [name, sku ? `(${sku})` : "", price ? `Rs. ${price}` : ""].filter(Boolean).join(" \xB7 ");
    }
    case "ITEM_UPDATED": {
      const before = asDict(data.before);
      const after = asDict(data.after);
      if (!before || !after) return "";
      return objectChanges(before, after, ["name", "sku", "barcode", "packLabel", "listPrice", "active"]).map(changeSummary).join(" \xB7 ");
    }
    default:
      return "";
  }
}
var FIELD_LABELS = {
  name: "Name",
  username: "Username",
  role: "Role",
  active: "Status",
  sku: "SKU",
  barcode: "Barcode",
  packLabel: "Pack",
  listPrice: "List price",
  rateLimitDelta: "Rate limit",
  orderPrefix: "Order prefix",
  cutoffTime: "Cutoff",
  customerName: "Customer",
  deliveryDate: "Delivery date",
  paymentMethod: "Payment method",
  remarks: "Remarks",
  deliveryAddress: "Delivery address",
  contactPhone: "Phone",
  deliveryNotes: "Delivery notes",
  codAmount: "Cash to collect",
  grandTotal: "Grand total",
  dispatcherName: "Dispatcher"
};
var ACTION_FIELDS = {
  USER_LOGIN: ["username", "role"],
  USER_CREATED: ["name", "username", "role", "active"],
  USER_UPDATED: ["name", "role", "active"],
  ITEM_CREATED: ["name", "sku", "barcode", "packLabel", "listPrice", "active"],
  ITEM_UPDATED: ["name", "sku", "barcode", "packLabel", "listPrice", "active"],
  SETTINGS_UPDATED: ["rateLimitDelta", "orderPrefix", "cutoffTime"],
  ORDER_UPDATED: [
    "customerName",
    "deliveryDate",
    "paymentMethod",
    "remarks",
    "deliveryAddress",
    "contactPhone",
    "deliveryNotes",
    "codAmount",
    "grandTotal"
  ]
};
function fieldLabel(key) {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  return key.replace(/([A-Z])/g, " $1").replace(/^./, (char) => char.toUpperCase());
}
function formatFieldValue(key, value) {
  const plain = text(value);
  if (plain === null) return null;
  if (key === "active") return value === true ? "Active" : "Inactive";
  if (key === "role") return titleCase(plain);
  if (key === "listPrice") return `Rs. ${plain}`;
  if (key === "rateLimitDelta") return `\xB1Rs. ${plain}`;
  if (key === "codAmount" || key === "grandTotal") return `Rs. ${plain}`;
  return plain;
}
function objectChanges(before, after, keys) {
  const fields = keys ?? Object.keys(after);
  const changes = [];
  for (const key of fields) {
    if (!(key in after)) continue;
    const beforeValue = key in before ? before[key] : null;
    const afterValue = after[key];
    if (beforeValue === afterValue) continue;
    changes.push({
      label: fieldLabel(key),
      before: formatFieldValue(key, beforeValue),
      after: formatFieldValue(key, afterValue)
    });
  }
  return changes;
}
function auditChanges(action, diff) {
  const data = parseDiff(diff);
  if (!data) return [];
  const before = asDict(data.before);
  const after = asDict(data.after);
  switch (action) {
    case "ORDER_STATUS_CHANGED": {
      const changes = [];
      const from = text(data.from);
      const to = text(data.to);
      if (from !== null || to !== null) {
        changes.push({
          label: "Status",
          before: from ? statusLabel(from) : from,
          after: to ? statusLabel(to) : to
        });
      }
      const note = text(data.note);
      if (note) changes.push({ label: "Note", before: null, after: note });
      return changes;
    }
    case "ORDER_DISPATCHER_ASSIGNED": {
      const before2 = asDict(data.before);
      const after2 = asDict(data.after);
      const beforeName = before2 ? text(before2.dispatcherName) : null;
      const afterName = after2 ? text(after2.dispatcherName) : null;
      if (beforeName === afterName) return [];
      return [{ label: "Dispatcher", before: beforeName, after: afterName }];
    }
    case "DEVICES_REVOKED": {
      const count = text(data.revokedCount);
      return count === null ? [] : [{ label: "Phones signed out", before: null, after: count }];
    }
    case "USER_UPDATED": {
      if (!before || !after) return [];
      const changes = objectChanges(before, after, ACTION_FIELDS.USER_UPDATED);
      if (after.passwordReset === true) changes.push({ label: "Password", before: null, after: "Reset" });
      return changes;
    }
    case "USER_CREATED":
    case "ITEM_CREATED":
      return objectChanges({}, data, ACTION_FIELDS[action]);
    case "ITEM_UPDATED":
    case "SETTINGS_UPDATED":
    case "ORDER_UPDATED":
      if (!before || !after) return [];
      return objectChanges(before, after, ACTION_FIELDS[action]);
    default:
      if (before && after) return objectChanges(before, after);
      return objectChanges({}, data);
  }
}

// shared/collections.ts
function cashAtDelivery(order) {
  return order.paymentMethod === "cash_on_delivery" ? order.codAmount ?? 0 : 0;
}
function collectedCash(order) {
  if (order.paymentMethod !== "cash_on_delivery") return 0;
  return order.collectedAmount ?? order.grandTotal;
}

// server/modules/push/push.service.ts
import * as webpush from "web-push";
var vapidConfigured = false;
function getVapidPublicKey() {
  return process.env.VAPID_PUBLIC || process.env.VITE_VAPID_PUBLIC_KEY || null;
}
function ensureVapid() {
  if (vapidConfigured) return true;
  const pub = getVapidPublicKey();
  const priv = process.env.VAPID_PRIVATE;
  if (!pub || !priv) return false;
  const subject = process.env.VAPID_SUBJECT || "mailto:admin@instabook.local";
  webpush.setVapidDetails(subject, pub, priv);
  vapidConfigured = true;
  return true;
}
async function sendEmailFallback(email, payload) {
  const webhookUrl = process.env.EMAIL_WEBHOOK_URL;
  if (!webhookUrl) {
    console.info(`[Email fallback] To: ${email} | ${payload.title}: ${payload.body}`);
    return false;
  }
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "noreply@instabook.local",
        to: email,
        subject: payload.title,
        text: payload.body,
        url: payload.url
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}
async function notifyUser(userId, payload) {
  await prisma.notification.create({
    data: {
      userId,
      title: payload.title,
      body: payload.body,
      url: payload.url ?? null,
      orderId: payload.orderId ?? null
    }
  }).catch(() => void 0);
  let sent = 0;
  if (ensureVapid()) {
    const subs = await prisma.pushSubscription.findMany({ where: { userId } });
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify(payload),
            { TTL: 60 * 60 * 24, urgency: "high" }
          );
          sent += 1;
        } catch (err) {
          const status = typeof err === "object" && err && "statusCode" in err ? err.statusCode : 0;
          if (status === 404 || status === 410) {
            await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => void 0);
          }
        }
      })
    );
  }
  let emailed = false;
  if (sent === 0) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).catch(() => null);
    if (user?.email) {
      emailed = await sendEmailFallback(user.email, payload);
    }
  }
  return { sent, emailed };
}
async function notifyAdmins(payload) {
  const admins = await prisma.user.findMany({
    where: { role: "admin", active: true },
    select: { id: true }
  });
  await Promise.all(admins.map((a) => notifyUser(a.id, payload)));
}

// server/modules/orders/orders.routes.ts
var ordersRouter = Router4();
var orderInclude = {
  booker: { select: { id: true, name: true, username: true } },
  dispatcher: { select: { id: true, name: true, username: true } },
  lines: true,
  statusEvents: {
    orderBy: { at: "asc" },
    include: { actor: { select: { name: true } } }
  }
};
var dispatcherOrderSelect = {
  id: true,
  orderNo: true,
  bookerId: true,
  booker: { select: { id: true, name: true, username: true } },
  dispatcherId: true,
  dispatcher: { select: { id: true, name: true, username: true } },
  status: true,
  grandTotal: true,
  customerName: true,
  deliveryDate: true,
  paymentMethod: true,
  remarks: true,
  deliveryAddress: true,
  contactPhone: true,
  deliveryNotes: true,
  codAmount: true,
  cancelReason: true,
  failedReason: true,
  deliveryPhoto: true,
  version: true,
  updatedAt: true,
  clientCreatedAt: true,
  syncedAt: true,
  lines: {
    select: {
      id: true,
      itemId: true,
      itemName: true,
      packLabel: true,
      qty: true
    }
  },
  statusEvents: {
    orderBy: { at: "asc" },
    select: {
      id: true,
      fromStatus: true,
      status: true,
      actorId: true,
      note: true,
      photoData: true,
      at: true,
      actor: { select: { name: true } }
    }
  }
};
function toFullOrderDTO(order) {
  return {
    id: order.id,
    orderNo: order.orderNo,
    bookerId: order.bookerId,
    bookerName: order.booker?.name,
    dispatcherId: order.dispatcherId ?? null,
    dispatcherName: order.dispatcher?.name ?? null,
    status: order.status,
    subtotal: order.subtotal,
    grandTotal: order.grandTotal,
    customerName: order.customerName ?? null,
    deliveryDate: order.deliveryDate ? order.deliveryDate.toISOString() : null,
    paymentMethod: order.paymentMethod || "cash_on_delivery",
    remarks: order.remarks,
    deliveryAddress: order.deliveryAddress ?? null,
    contactPhone: order.contactPhone ?? null,
    deliveryNotes: order.deliveryNotes ?? null,
    codAmount: order.codAmount ?? null,
    cancelReason: order.cancelReason ?? null,
    failedReason: order.failedReason ?? null,
    deliveryPhoto: order.deliveryPhoto ?? null,
    version: order.version,
    updatedAt: order.updatedAt.toISOString(),
    clientCreatedAt: order.clientCreatedAt.toISOString(),
    syncedAt: order.syncedAt.toISOString(),
    lines: order.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      itemName: l.itemName,
      packLabel: l.packLabel,
      qty: l.qty,
      listPrice: l.listPrice,
      rate: l.rate,
      lineTotal: l.lineTotal
    })),
    statusEvents: order.statusEvents.map((e) => ({
      id: e.id,
      fromStatus: e.fromStatus ?? null,
      status: e.status,
      actorId: e.actorId,
      actorName: e.actor?.name,
      note: e.note,
      photoData: e.photoData ?? null,
      at: e.at.toISOString()
    }))
  };
}
function toDispatcherOrderDTO(order) {
  const paymentMethod = order.paymentMethod || "cash_on_delivery";
  return {
    id: order.id,
    orderNo: order.orderNo,
    bookerId: order.bookerId,
    bookerName: order.booker?.name,
    dispatcherId: order.dispatcherId ?? null,
    dispatcherName: order.dispatcher?.name ?? null,
    status: order.status,
    // Delivery amount fallback: cash to collect when set, otherwise the order total.
    grandTotal: order.grandTotal,
    customerName: order.customerName ?? null,
    deliveryDate: order.deliveryDate ? order.deliveryDate.toISOString() : null,
    paymentMethod,
    remarks: order.remarks,
    deliveryAddress: order.deliveryAddress ?? null,
    contactPhone: order.contactPhone ?? null,
    deliveryNotes: order.deliveryNotes ?? null,
    // COD collect amount only when cash_on_delivery; zero/null for prepaid.
    // Per-item prices and subtotal are never exposed.
    codAmount: paymentMethod === "cash_on_delivery" ? order.codAmount ?? null : null,
    cancelReason: order.cancelReason ?? null,
    failedReason: order.failedReason ?? null,
    deliveryPhoto: order.deliveryPhoto ?? null,
    version: order.version,
    updatedAt: order.updatedAt.toISOString(),
    clientCreatedAt: order.clientCreatedAt.toISOString(),
    syncedAt: order.syncedAt.toISOString(),
    lines: order.lines.map((l) => ({
      id: l.id,
      itemId: l.itemId,
      itemName: l.itemName,
      packLabel: l.packLabel,
      qty: l.qty
    })),
    statusEvents: order.statusEvents.map((e) => ({
      id: e.id,
      fromStatus: e.fromStatus ?? null,
      status: e.status,
      actorId: e.actorId,
      actorName: e.actor?.name,
      note: e.note,
      photoData: e.photoData ?? null,
      at: e.at.toISOString()
    }))
  };
}
async function computeLines(input) {
  const settings = await getSettings();
  const itemIds = [...new Set(input.map((l) => l.itemId))];
  const dbItems = await prisma.item.findMany({ where: { id: { in: itemIds } } });
  const itemMap = new Map(dbItems.map((i) => [i.id, i]));
  const lines = [];
  for (const line of input) {
    const item = itemMap.get(line.itemId);
    if (!item) return { ok: false, error: `Item ${line.itemId} not found` };
    if (!item.active) return { ok: false, error: `${item.name} is inactive and cannot be ordered` };
    if (!isRateWithinLimit(line.rate, item.listPrice, settings.rateLimitDelta)) {
      return {
        ok: false,
        error: `Rate for ${item.name} must stay within Rs. ${item.listPrice} \xB1 ${settings.rateLimitDelta}`
      };
    }
    const cleanRate = roundMoney(line.rate);
    lines.push({
      itemId: item.id,
      itemName: item.name,
      packLabel: item.packLabel,
      qty: line.qty,
      listPrice: item.listPrice,
      rate: cleanRate,
      lineTotal: roundMoney(line.qty * cleanRate)
    });
  }
  return { ok: true, lines, subtotal: roundMoney(lines.reduce((acc, l) => acc + l.lineTotal, 0)) };
}
function formatDateStamp(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}
function sortDispatchOrders(orders) {
  return [...orders].sort((a, b) => {
    const aDue = a.deliveryDate ? a.deliveryDate.getTime() : null;
    const bDue = b.deliveryDate ? b.deliveryDate.getTime() : null;
    if (aDue !== null && bDue !== null && aDue !== bDue) return aDue - bDue;
    if (aDue !== null && bDue === null) return -1;
    if (aDue === null && bDue !== null) return 1;
    return b.clientCreatedAt.getTime() - a.clientCreatedAt.getTime();
  });
}
ordersRouter.get("/", requireAuth, async (req, res) => {
  const role = req.user.role;
  const baseWhere = {};
  if (role === "booker") {
    baseWhere.bookerId = req.user.id;
  } else if (role === "dispatcher") {
    baseWhere.dispatcherId = req.user.id;
    baseWhere.status = { in: ["dispatched", "failed_delivery", "delivered"] };
  } else {
    if (typeof req.query.bookerId === "string" && req.query.bookerId) {
      baseWhere.bookerId = req.query.bookerId;
    }
    if (typeof req.query.dispatcherId === "string" && req.query.dispatcherId) {
      if (req.query.dispatcherId === "unassigned") {
        baseWhere.dispatcherId = null;
      } else {
        baseWhere.dispatcherId = req.query.dispatcherId;
      }
    }
  }
  const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
  if (search) {
    baseWhere.OR = [
      { orderNo: { contains: search } },
      { customerName: { contains: search } },
      { remarks: { contains: search } },
      { booker: { name: { contains: search } } },
      { booker: { username: { contains: search } } },
      { lines: { some: { itemName: { contains: search } } } }
    ];
  }
  const from = typeof req.query.from === "string" && req.query.from ? new Date(req.query.from) : null;
  const to = typeof req.query.to === "string" && req.query.to ? new Date(req.query.to) : null;
  if (from || to) {
    baseWhere.clientCreatedAt = {
      ...from && !Number.isNaN(from.valueOf()) ? { gte: from } : {},
      ...to && !Number.isNaN(to.valueOf()) ? { lte: new Date(to.getTime() + 86399999) } : {}
    };
  }
  const where = { ...baseWhere };
  const requestedStatus = typeof req.query.status === "string" ? req.query.status : "";
  if (requestedStatus) {
    if (role === "dispatcher") {
      where.status = ["dispatched", "failed_delivery", "delivered"].includes(requestedStatus) ? requestedStatus : "__none__";
    } else {
      where.status = requestedStatus;
    }
  }
  if (role === "dispatcher") {
    const [orders2, groupedCounts2] = await Promise.all([
      prisma.order.findMany({
        where,
        select: dispatcherOrderSelect,
        orderBy: [{ deliveryDate: "asc" }, { clientCreatedAt: "desc" }],
        take: 300
      }),
      prisma.order.groupBy({
        by: ["status"],
        where: baseWhere,
        _count: { _all: true }
      })
    ]);
    const counts2 = {};
    for (const row of groupedCounts2) {
      counts2[row.status] = row._count._all;
    }
    res.json({ orders: sortDispatchOrders(orders2).map(toDispatcherOrderDTO), counts: counts2 });
    return;
  }
  const [orders, groupedCounts] = await Promise.all([
    prisma.order.findMany({
      where,
      include: orderInclude,
      orderBy: { clientCreatedAt: "desc" },
      take: 300
    }),
    prisma.order.groupBy({
      by: ["status"],
      where: baseWhere,
      _count: { _all: true }
    })
  ]);
  const counts = {};
  for (const row of groupedCounts) {
    counts[row.status] = row._count._all;
  }
  res.json({ orders: orders.map(toFullOrderDTO), counts });
});
ordersRouter.get("/:id/audit", requireAuth, requireRole("admin"), async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.order.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  const logs = await prisma.auditLog.findMany({
    where: { entity: "Order", entityId: id },
    orderBy: { at: "desc" },
    take: 100,
    include: { actor: { select: { name: true, username: true } } }
  });
  res.json({
    logs: logs.map((l) => ({
      id: l.id,
      actorName: l.actor.name,
      actorUsername: l.actor.username,
      action: l.action,
      entity: l.entity,
      entityId: l.entityId,
      diff: l.diff,
      summary: summarizeAudit(l.action, l.diff),
      changes: auditChanges(l.action, l.diff),
      at: l.at.toISOString()
    }))
  });
});
ordersRouter.get("/:id", requireAuth, async (req, res) => {
  const id = String(req.params.id);
  const role = req.user.role;
  if (role === "dispatcher") {
    const order2 = await prisma.order.findUnique({
      where: { id },
      select: dispatcherOrderSelect
    });
    if (!order2) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (order2.dispatcherId !== req.user.id || !["dispatched", "failed_delivery", "delivered"].includes(order2.status)) {
      res.status(403).json({ error: "This order is not assigned to you" });
      return;
    }
    res.json({ order: toDispatcherOrderDTO(order2) });
    return;
  }
  const order = await prisma.order.findUnique({
    where: { id },
    include: orderInclude
  });
  if (!order) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  if (role === "booker" && order.bookerId !== req.user.id) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  res.json({ order: toFullOrderDTO(order) });
});
ordersRouter.post("/", requireAuth, async (req, res) => {
  if (!hasPermission(req.user.role, "order:create")) {
    res.status(403).json({ error: "Dispatchers cannot create orders" });
    return;
  }
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid order payload" });
    return;
  }
  const idempotencyHeader = req.get("Idempotency-Key");
  if (idempotencyHeader && idempotencyHeader !== parsed.data.id) {
    res.status(400).json({ error: "Idempotency-Key header does not match order id" });
    return;
  }
  const existing = await prisma.order.findUnique({
    where: { id: parsed.data.id },
    include: orderInclude
  });
  if (existing) {
    if (existing.bookerId !== req.user.id && req.user.role !== "admin") {
      res.status(403).json({ error: "Order id belongs to another booker" });
      return;
    }
    res.status(200).json(toFullOrderDTO(existing));
    return;
  }
  const settings = await getSettings();
  const computed = await computeLines(parsed.data.lines);
  if (!computed.ok) {
    res.status(400).json({ error: computed.error });
    return;
  }
  const computedLines = computed.lines;
  const subtotal = computed.subtotal;
  const grandTotal = subtotal;
  const paymentMethod = parsed.data.paymentMethod ?? "cash_on_delivery";
  const codAmount = paymentMethod === "cash_on_delivery" ? grandTotal : null;
  const dateStamp = formatDateStamp(/* @__PURE__ */ new Date());
  const prefix = `${settings.orderPrefix}-${dateStamp}-`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const latest = await tx.order.findFirst({
          where: { orderNo: { startsWith: prefix } },
          orderBy: { orderNo: "desc" },
          select: { orderNo: true }
        });
        const prevSeq = latest?.orderNo ? Number(latest.orderNo.slice(prefix.length)) || 0 : 0;
        const orderNo = `${prefix}${String(prevSeq + 1).padStart(3, "0")}`;
        return tx.order.create({
          data: {
            id: parsed.data.id,
            orderNo,
            bookerId: req.user.id,
            status: "submitted",
            subtotal,
            grandTotal,
            customerName: parsed.data.customerName ?? null,
            deliveryDate: parsed.data.deliveryDate ? new Date(parsed.data.deliveryDate) : null,
            paymentMethod,
            codAmount,
            remarks: parsed.data.remarks ?? null,
            deliveryAddress: parsed.data.deliveryAddress ?? null,
            contactPhone: parsed.data.contactPhone ?? null,
            deliveryNotes: parsed.data.deliveryNotes ?? null,
            clientCreatedAt: new Date(parsed.data.clientCreatedAt),
            lines: { create: computedLines },
            statusEvents: {
              create: {
                fromStatus: null,
                status: "submitted",
                actorId: req.user.id,
                note: "Order submitted"
              }
            }
          },
          include: orderInclude
        });
      });
      await writeAuditLog({
        actorId: req.user.id,
        action: "ORDER_CREATED",
        entity: "Order",
        entityId: created.id,
        diff: {
          orderNo: created.orderNo,
          customerName: created.customerName,
          paymentMethod: created.paymentMethod,
          grandTotal: created.grandTotal
        }
      });
      void notifyAdmins({
        title: "New Order Submitted",
        body: `${req.user.name} submitted ${created.orderNo ?? "an order"} (${formatPKR(grandTotal)})`,
        orderId: created.id,
        url: `/admin/orders/${created.id}`
      }).catch(() => void 0);
      res.status(201).json(toFullOrderDTO(created));
      return;
    } catch (err) {
      if (typeof err === "object" && err && "code" in err && err.code === "P2002" && attempt < 2) {
        continue;
      }
      throw err;
    }
  }
});
ordersRouter.patch("/:id/status", requireAuth, async (req, res) => {
  const id = String(req.params.id);
  const parsed = updateOrderStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid status update" });
    return;
  }
  const existing = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!existing) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  if (parsed.data.expectedVersion !== void 0 && existing.version !== parsed.data.expectedVersion) {
    res.status(409).json({
      error: "Concurrency conflict: this order was updated by someone else. Refresh to see the latest state.",
      currentOrder: req.user.role === "dispatcher" ? toDispatcherOrderDTO(existing) : toFullOrderDTO(existing)
    });
    return;
  }
  const currentStatus = existing.status;
  const nextStatus = parsed.data.status;
  const assigned = existing.dispatcherId === req.user.id;
  const isOwner = existing.bookerId === req.user.id;
  if (!ALLOWED_STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus)) {
    res.status(409).json({
      error: `Cannot transition order from ${currentStatus} to ${nextStatus}`
    });
    return;
  }
  if (!canChangeOrderStatus(req.user.role, currentStatus, nextStatus, assigned, isOwner)) {
    res.status(403).json({ error: "You are not allowed to make this status change" });
    return;
  }
  if (nextStatus === "dispatched" && !existing.dispatcherId) {
    res.status(400).json({ error: "Assign a dispatcher before dispatching this order" });
    return;
  }
  const trimmedNote = parsed.data.note?.trim() ?? "";
  if (nextStatus === "failed_delivery" && !trimmedNote) {
    res.status(400).json({ error: "Please write the reason the delivery failed" });
    return;
  }
  if (nextStatus === "cancelled" && !trimmedNote) {
    res.status(400).json({ error: "Please provide a reason for cancelling this order" });
    return;
  }
  const deliveryPhoto = nextStatus === "delivered" ? parsed.data.deliveryPhoto ?? null : null;
  const updated = await prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id },
      data: {
        status: nextStatus,
        version: { increment: 1 },
        ...nextStatus === "cancelled" ? { cancelReason: trimmedNote } : {},
        ...nextStatus === "failed_delivery" ? { failedReason: trimmedNote } : {},
        ...nextStatus === "delivered" ? { collectedAmount: cashAtDelivery(existing), codAmount: null, deliveryPhoto } : {}
      }
    });
    await tx.statusEvent.create({
      data: {
        orderId: id,
        fromStatus: currentStatus,
        status: nextStatus,
        actorId: req.user.id,
        note: trimmedNote || null,
        photoData: deliveryPhoto
      }
    });
    return tx.order.findUniqueOrThrow({ where: { id }, include: orderInclude });
  });
  await writeAuditLog({
    actorId: req.user.id,
    action: "ORDER_STATUS_CHANGED",
    entity: "Order",
    entityId: id,
    diff: { from: currentStatus, to: nextStatus, note: trimmedNote || null }
  });
  const orderRef = updated.orderNo ?? updated.id.slice(0, 8);
  const pushText = {
    submitted: null,
    confirmed: { title: "Order Confirmed", body: `${orderRef} confirmed by the office` },
    dispatched: { title: "Order Dispatched", body: `${orderRef} is out for delivery` },
    delivered: { title: "Order Delivered", body: `${orderRef} was delivered` },
    failed_delivery: {
      title: "Delivery Failed",
      body: `${orderRef} delivery failed: ${trimmedNote}`
    },
    cancelled: { title: "Order Cancelled", body: `${orderRef} cancelled: ${trimmedNote}` }
  };
  if (nextStatus === "failed_delivery") {
    void notifyAdmins({
      title: "Delivery Failed",
      body: `${orderRef} was not delivered (${trimmedNote}). Reschedule or cancel.`,
      orderId: updated.id,
      url: `/admin/orders/${updated.id}`
    }).catch(() => void 0);
    void notifyUser(updated.bookerId, {
      title: "Delivery Failed",
      body: `${orderRef} delivery failed: ${trimmedNote}`,
      orderId: updated.id,
      url: `/orders/${updated.id}`
    }).catch(() => void 0);
  } else if (nextStatus === "cancelled" && req.user.id === updated.bookerId) {
    void notifyAdmins({
      title: "Order Cancelled by Booker",
      body: `${req.user.name} cancelled ${orderRef}: ${trimmedNote}`,
      orderId: updated.id,
      url: `/admin/orders/${updated.id}`
    }).catch(() => void 0);
  } else {
    const msg = pushText[nextStatus];
    if (msg) {
      void notifyUser(updated.bookerId, {
        title: msg.title,
        body: msg.body,
        orderId: updated.id,
        url: `/orders/${updated.id}`
      }).catch(() => void 0);
    }
  }
  res.json({
    order: req.user.role === "dispatcher" ? toDispatcherOrderDTO(updated) : toFullOrderDTO(updated)
  });
});
ordersRouter.patch("/:id/assign", requireAuth, requireRole("admin"), async (req, res) => {
  const id = String(req.params.id);
  const parsed = assignDispatcherSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid dispatcher" });
    return;
  }
  const existing = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!existing) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  if (parsed.data.expectedVersion !== void 0 && existing.version !== parsed.data.expectedVersion) {
    res.status(409).json({
      error: "Concurrency conflict: this order was updated by someone else. Refresh before assigning.",
      currentOrder: toFullOrderDTO(existing)
    });
    return;
  }
  if (existing.status === "delivered" || existing.status === "cancelled") {
    res.status(409).json({ error: "This order is already closed" });
    return;
  }
  if (existing.status === "submitted") {
    res.status(409).json({ error: "Confirm the order before assigning a dispatcher" });
    return;
  }
  let dispatcher = null;
  if (parsed.data.dispatcherId) {
    const found = await prisma.user.findUnique({ where: { id: parsed.data.dispatcherId } });
    if (!found || found.role !== "dispatcher" || !found.active) {
      res.status(400).json({ error: "Choose an active dispatcher" });
      return;
    }
    dispatcher = { id: found.id, name: found.name };
  } else if (existing.status === "dispatched" || existing.status === "failed_delivery") {
    res.status(400).json({ error: "Select a dispatcher for a dispatched order" });
    return;
  }
  const shouldMoveToDispatched = dispatcher !== null && (existing.status === "confirmed" || existing.status === "failed_delivery");
  const nextStatus = shouldMoveToDispatched ? "dispatched" : existing.status;
  const updated = await prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id },
      data: {
        dispatcherId: dispatcher?.id ?? null,
        status: nextStatus,
        version: { increment: 1 }
      }
    });
    if (shouldMoveToDispatched) {
      await tx.statusEvent.create({
        data: {
          orderId: id,
          fromStatus: existing.status,
          status: "dispatched",
          actorId: req.user.id,
          note: dispatcher ? `Assigned to ${dispatcher.name}` : null
        }
      });
    }
    return tx.order.findUniqueOrThrow({ where: { id }, include: orderInclude });
  });
  await writeAuditLog({
    actorId: req.user.id,
    action: "ORDER_DISPATCHER_ASSIGNED",
    entity: "Order",
    entityId: id,
    diff: {
      before: { dispatcherId: existing.dispatcherId, dispatcherName: existing.dispatcher?.name ?? null },
      after: { dispatcherId: updated.dispatcherId, dispatcherName: updated.dispatcher?.name ?? null }
    }
  });
  if (shouldMoveToDispatched) {
    await writeAuditLog({
      actorId: req.user.id,
      action: "ORDER_STATUS_CHANGED",
      entity: "Order",
      entityId: id,
      diff: {
        from: existing.status,
        to: "dispatched",
        note: dispatcher ? `Assigned to ${dispatcher.name}` : null
      }
    });
  }
  const orderRef = updated.orderNo ?? updated.id.slice(0, 8);
  if (dispatcher) {
    void notifyUser(dispatcher.id, {
      title: "New Delivery Assigned",
      body: `${orderRef} has been assigned to you`,
      orderId: updated.id,
      url: `/dispatch/orders/${updated.id}`
    }).catch(() => void 0);
  }
  if (shouldMoveToDispatched) {
    void notifyUser(updated.bookerId, {
      title: "Order Dispatched",
      body: `${orderRef} assigned to ${dispatcher?.name ?? "dispatcher"} and out for delivery`,
      orderId: updated.id,
      url: `/orders/${updated.id}`
    }).catch(() => void 0);
  }
  res.json({ order: toFullOrderDTO(updated) });
});
ordersRouter.patch("/:id", requireAuth, async (req, res) => {
  const id = String(req.params.id);
  const parsed = updateOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid order update" });
    return;
  }
  const existing = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!existing) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  const role = req.user.role;
  if (role === "dispatcher") {
    res.status(403).json({ error: "Dispatchers cannot edit orders" });
    return;
  }
  if (role === "booker" && (existing.bookerId !== req.user.id || existing.status !== "submitted")) {
    res.status(403).json({ error: "You can only edit your own order before the office confirms it" });
    return;
  }
  if (existing.status === "delivered" || existing.status === "cancelled") {
    res.status(409).json({ error: "This order is already closed" });
    return;
  }
  if (parsed.data.expectedVersion !== void 0 && existing.version !== parsed.data.expectedVersion || parsed.data.expectedUpdatedAt !== void 0 && existing.updatedAt.toISOString() !== parsed.data.expectedUpdatedAt) {
    res.status(409).json({
      error: "Concurrency conflict: this order was modified by someone else. Refresh to see the latest changes.",
      currentOrder: toFullOrderDTO(existing)
    });
    return;
  }
  if (parsed.data.codAmount !== void 0 && role !== "admin") {
    res.status(403).json({ error: "Only the office can set the cash amount" });
    return;
  }
  if (parsed.data.lines && existing.status !== "submitted" && existing.status !== "confirmed") {
    res.status(400).json({ error: "Items cannot be changed after the order is dispatched" });
    return;
  }
  let computedLines = null;
  let newSubtotal = null;
  if (parsed.data.lines) {
    const computed = await computeLines(parsed.data.lines);
    if (!computed.ok) {
      res.status(400).json({ error: computed.error });
      return;
    }
    computedLines = computed.lines;
    newSubtotal = computed.subtotal;
  }
  const nextPaymentMethod = parsed.data.paymentMethod ?? existing.paymentMethod;
  const nextGrandTotal = newSubtotal ?? existing.grandTotal;
  let nextCodAmount = parsed.data.codAmount;
  if (nextCodAmount === void 0) {
    if (parsed.data.paymentMethod === "prepaid") {
      nextCodAmount = null;
    } else if (nextPaymentMethod === "cash_on_delivery" && (parsed.data.paymentMethod === "cash_on_delivery" || newSubtotal !== null)) {
      nextCodAmount = nextGrandTotal;
    }
  }
  const updated = await prisma.$transaction(async (tx) => {
    if (computedLines) {
      await tx.orderLine.deleteMany({ where: { orderId: id } });
      await tx.orderLine.createMany({ data: computedLines.map((line) => ({ ...line, orderId: id })) });
    }
    return tx.order.update({
      where: { id },
      data: {
        version: { increment: 1 },
        ...parsed.data.customerName !== void 0 ? { customerName: parsed.data.customerName } : {},
        ...parsed.data.deliveryDate !== void 0 ? { deliveryDate: parsed.data.deliveryDate ? new Date(parsed.data.deliveryDate) : null } : {},
        ...parsed.data.paymentMethod !== void 0 ? { paymentMethod: parsed.data.paymentMethod } : {},
        ...parsed.data.remarks !== void 0 ? { remarks: parsed.data.remarks } : {},
        ...parsed.data.deliveryAddress !== void 0 ? { deliveryAddress: parsed.data.deliveryAddress } : {},
        ...parsed.data.contactPhone !== void 0 ? { contactPhone: parsed.data.contactPhone } : {},
        ...parsed.data.deliveryNotes !== void 0 ? { deliveryNotes: parsed.data.deliveryNotes } : {},
        ...nextCodAmount !== void 0 ? { codAmount: nextCodAmount } : {},
        ...newSubtotal !== null ? { subtotal: newSubtotal, grandTotal: newSubtotal } : {}
      },
      include: orderInclude
    });
  });
  await writeAuditLog({
    actorId: req.user.id,
    action: "ORDER_UPDATED",
    entity: "Order",
    entityId: id,
    diff: {
      before: {
        customerName: existing.customerName,
        deliveryDate: existing.deliveryDate ? existing.deliveryDate.toISOString() : null,
        paymentMethod: existing.paymentMethod,
        remarks: existing.remarks,
        deliveryAddress: existing.deliveryAddress,
        contactPhone: existing.contactPhone,
        deliveryNotes: existing.deliveryNotes,
        codAmount: existing.codAmount,
        grandTotal: existing.grandTotal
      },
      after: {
        customerName: updated.customerName,
        deliveryDate: updated.deliveryDate ? updated.deliveryDate.toISOString() : null,
        paymentMethod: updated.paymentMethod,
        remarks: updated.remarks,
        deliveryAddress: updated.deliveryAddress,
        contactPhone: updated.contactPhone,
        deliveryNotes: updated.deliveryNotes,
        codAmount: updated.codAmount,
        grandTotal: updated.grandTotal
      }
    }
  });
  res.json({ order: toFullOrderDTO(updated) });
});

// server/modules/push/push.routes.ts
import { Router as Router5 } from "express";
var pushRouter = Router5();
pushRouter.get("/vapid-public-key", requireAuth, (_req, res) => {
  res.json({ publicKey: getVapidPublicKey() });
});
pushRouter.post("/subscribe", requireAuth, async (req, res) => {
  const parsed = pushSubscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid push subscription" });
    return;
  }
  const sub = await prisma.pushSubscription.upsert({
    where: { endpoint: parsed.data.endpoint },
    update: {
      userId: req.user.id,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: req.get("user-agent")?.slice(0, 200) || null
    },
    create: {
      userId: req.user.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: req.get("user-agent")?.slice(0, 200) || null
    }
  });
  res.status(201).json({ id: sub.id });
});
pushRouter.delete("/subscribe", requireAuth, async (req, res) => {
  const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint : null;
  if (endpoint) {
    await prisma.pushSubscription.deleteMany({
      where: { userId: req.user.id, endpoint }
    });
  } else {
    await prisma.pushSubscription.deleteMany({
      where: { userId: req.user.id }
    });
  }
  res.json({ ok: true });
});
pushRouter.post("/test", requireAuth, async (req, res) => {
  const result = await notifyUser(req.user.id, {
    title: "InstaBook Alerts Active",
    body: "Order dispatch and confirmation updates will arrive here.",
    url: "/orders"
  });
  res.json(result);
});

// server/modules/reports/reports.routes.ts
import { Router as Router6 } from "express";
var reportsRouter = Router6();
function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
function dayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
reportsRouter.get("/booker", requireAuth, requireRole("booker", "admin"), async (req, res) => {
  const targetBookerId = req.user.role === "admin" && typeof req.query.bookerId === "string" && req.query.bookerId ? req.query.bookerId : req.user.id;
  const orders = await prisma.order.findMany({
    where: { bookerId: targetBookerId },
    include: { lines: true },
    orderBy: { clientCreatedAt: "desc" }
  });
  const todayKey = dayKey(/* @__PURE__ */ new Date());
  let todayOrders = 0;
  let todayTotal = 0;
  let todayUnits = 0;
  let totalOrders = 0;
  let totalSales = 0;
  const statusCounts = {
    submitted: 0,
    confirmed: 0,
    dispatched: 0,
    delivered: 0,
    failed_delivery: 0,
    cancelled: 0
  };
  const dailyMap = /* @__PURE__ */ new Map();
  for (const order of orders) {
    statusCounts[order.status] = (statusCounts[order.status] || 0) + 1;
    const isCancelled = order.status === "cancelled";
    const dKey = dayKey(order.clientCreatedAt);
    if (!isCancelled) {
      totalOrders += 1;
      totalSales = roundMoney(totalSales + order.grandTotal);
      if (dKey === todayKey) {
        todayOrders += 1;
        todayTotal = roundMoney(todayTotal + order.grandTotal);
        todayUnits += order.lines.reduce((s, l) => s + l.qty, 0);
      }
      const prev = dailyMap.get(dKey) ?? { date: dKey, orders: 0, sales: 0 };
      prev.orders += 1;
      prev.sales = roundMoney(prev.sales + order.grandTotal);
      dailyMap.set(dKey, prev);
    }
  }
  const dailyTrend = [...dailyMap.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14);
  res.json({
    todaySummary: { date: todayKey, orders: todayOrders, sales: todayTotal, units: todayUnits },
    overall: { orders: totalOrders, sales: totalSales },
    statusCounts,
    dailyTrend
  });
});
reportsRouter.get("/dispatcher", requireAuth, requireRole("dispatcher"), async (req, res) => {
  const orders = await prisma.order.findMany({
    where: { dispatcherId: req.user.id, status: { in: ["dispatched", "delivered"] } },
    select: {
      id: true,
      orderNo: true,
      status: true,
      customerName: true,
      deliveryAddress: true,
      paymentMethod: true,
      codAmount: true,
      collectedAmount: true,
      grandTotal: true,
      updatedAt: true,
      statusEvents: { where: { status: "delivered" }, select: { at: true }, orderBy: { at: "desc" }, take: 1 }
    }
  });
  const report = { collections: [], outstanding: { orders: 0, amount: 0 } };
  for (const order of orders) {
    if (order.status === "dispatched") {
      const due = cashAtDelivery(order);
      if (due > 0) {
        report.outstanding.orders += 1;
        report.outstanding.amount = roundMoney(report.outstanding.amount + due);
      }
      continue;
    }
    const amount = collectedCash(order);
    if (amount <= 0) continue;
    report.collections.push({
      orderId: order.id,
      orderNo: order.orderNo,
      customerName: order.customerName,
      deliveryAddress: order.deliveryAddress,
      amount,
      collectedAt: (order.statusEvents[0]?.at ?? order.updatedAt).toISOString()
    });
  }
  report.collections.sort((a, b) => b.collectedAt.localeCompare(a.collectedAt));
  res.json(report);
});
reportsRouter.get("/admin", requireAuth, requireRole("admin"), async (req, res) => {
  const now = /* @__PURE__ */ new Date();
  const defaultFrom = new Date(startOfDay(now).getTime() - 29 * 864e5);
  const parsedFrom = typeof req.query.from === "string" && req.query.from ? new Date(req.query.from) : defaultFrom;
  const parsedTo = typeof req.query.to === "string" && req.query.to ? new Date(req.query.to) : now;
  const fromDate = Number.isNaN(parsedFrom.valueOf()) ? defaultFrom : startOfDay(parsedFrom);
  const toDate = Number.isNaN(parsedTo.valueOf()) ? now : new Date(startOfDay(parsedTo).getTime() + 86399999);
  const orders = await prisma.order.findMany({
    where: {
      clientCreatedAt: { gte: fromDate, lte: toDate }
    },
    include: {
      booker: { select: { id: true, name: true, username: true } },
      dispatcher: { select: { id: true, name: true, username: true } },
      lines: { include: { item: { select: { sku: true } } } }
    },
    orderBy: { clientCreatedAt: "desc" }
  });
  let orderCount = 0;
  let cancelledCount = 0;
  let deliveredCount = 0;
  let failedCount = 0;
  let grossSales = 0;
  const statusCounts = {
    submitted: 0,
    confirmed: 0,
    dispatched: 0,
    delivered: 0,
    failed_delivery: 0,
    cancelled: 0
  };
  const dailyMap = /* @__PURE__ */ new Map();
  const itemMap = /* @__PURE__ */ new Map();
  const bookerMap = /* @__PURE__ */ new Map();
  const dispatcherMap = /* @__PURE__ */ new Map();
  for (const order of orders) {
    statusCounts[order.status] = (statusCounts[order.status] || 0) + 1;
    if (order.status === "delivered") deliveredCount += 1;
    if (order.status === "failed_delivery") failedCount += 1;
    if (order.dispatcherId && order.dispatcher) {
      const dispEntry = dispatcherMap.get(order.dispatcherId) ?? {
        dispatcherId: order.dispatcherId,
        dispatcherName: order.dispatcher.name,
        username: order.dispatcher.username,
        assignedCount: 0,
        deliveredCount: 0,
        failedCount: 0,
        activeCount: 0
      };
      dispEntry.assignedCount += 1;
      if (order.status === "delivered") dispEntry.deliveredCount += 1;
      else if (order.status === "failed_delivery") dispEntry.failedCount += 1;
      else if (order.status === "dispatched" || order.status === "confirmed") dispEntry.activeCount += 1;
      dispatcherMap.set(order.dispatcherId, dispEntry);
    }
    if (order.status === "cancelled") {
      cancelledCount += 1;
      continue;
    }
    orderCount += 1;
    grossSales = roundMoney(grossSales + order.grandTotal);
    const dKey = dayKey(order.clientCreatedAt);
    const dEntry = dailyMap.get(dKey) ?? { date: dKey, orders: 0, sales: 0 };
    dEntry.orders += 1;
    dEntry.sales = roundMoney(dEntry.sales + order.grandTotal);
    dailyMap.set(dKey, dEntry);
    const bEntry = bookerMap.get(order.bookerId) ?? {
      bookerId: order.bookerId,
      bookerName: order.booker.name,
      username: order.booker.username,
      orderCount: 0,
      deliveredCount: 0,
      sales: 0
    };
    bEntry.orderCount += 1;
    if (order.status === "delivered") bEntry.deliveredCount += 1;
    bEntry.sales = roundMoney(bEntry.sales + order.grandTotal);
    bookerMap.set(order.bookerId, bEntry);
    for (const line of order.lines) {
      const iEntry = itemMap.get(line.itemId) ?? {
        itemId: line.itemId,
        itemName: line.itemName,
        sku: line.item.sku,
        packLabel: line.packLabel,
        qty: 0,
        revenue: 0
      };
      iEntry.qty += line.qty;
      iEntry.revenue = roundMoney(iEntry.revenue + line.lineTotal);
      itemMap.set(line.itemId, iEntry);
    }
  }
  const deliveryAttempts = deliveredCount + failedCount;
  const deliverySuccessRate = deliveryAttempts > 0 ? roundMoney(deliveredCount / deliveryAttempts * 100) : null;
  res.json({
    range: { from: dayKey(fromDate), to: dayKey(toDate) },
    statusCounts,
    salesSummary: {
      orderCount,
      cancelledCount,
      deliveredCount,
      failedCount,
      deliverySuccessRate,
      grossSales,
      avgOrderValue: orderCount > 0 ? roundMoney(grossSales / orderCount) : 0,
      dailyTrend: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date))
    },
    itemWise: [...itemMap.values()].sort((a, b) => b.revenue - a.revenue),
    bookerWise: [...bookerMap.values()].sort((a, b) => b.sales - a.sales),
    dispatcherWise: [...dispatcherMap.values()].sort((a, b) => b.assignedCount - a.assignedCount)
  });
});

// server/modules/settings/settings.routes.ts
import { Router as Router7 } from "express";
var settingsRouter = Router7();
settingsRouter.get("/settings", requireAuth, async (_req, res) => {
  res.json({ settings: await getSettings() });
});
settingsRouter.put("/settings", requireAuth, requireRole("admin"), async (req, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid settings" });
    return;
  }
  const before = await getSettings();
  const updates = [
    { key: "rate_limit_delta", value: String(parsed.data.rateLimitDelta) },
    { key: "order_prefix", value: parsed.data.orderPrefix },
    { key: "cutoff_time", value: parsed.data.cutoffTime }
  ];
  await prisma.$transaction(
    updates.map(
      (u) => prisma.setting.upsert({
        where: { key: u.key },
        update: { value: u.value },
        create: { key: u.key, value: u.value }
      })
    )
  );
  await writeAuditLog({
    actorId: req.user.id,
    action: "SETTINGS_UPDATED",
    entity: "Setting",
    entityId: "global",
    diff: { before, after: parsed.data }
  });
  res.json({ settings: parsed.data });
});
settingsRouter.get("/audit", requireAuth, requireRole("admin"), async (req, res) => {
  const queryString = (value) => typeof value === "string" ? value.trim() : "";
  const search = queryString(req.query.q).slice(0, 120);
  const action = queryString(req.query.action);
  const entity = queryString(req.query.entity);
  const actorId = queryString(req.query.actorId);
  const limitRaw = Number(req.query.limit);
  const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, Math.floor(limitRaw))) : 100;
  const where = {};
  if (action) where.action = action;
  if (entity) where.entity = entity;
  if (actorId) where.actorId = actorId;
  const from = queryString(req.query.from);
  const to = queryString(req.query.to);
  const fromDate = from ? new Date(from) : null;
  const toDate = to ? new Date(to) : null;
  if (fromDate || toDate) {
    where.at = {
      ...fromDate && !Number.isNaN(fromDate.valueOf()) ? { gte: fromDate } : {},
      ...toDate && !Number.isNaN(toDate.valueOf()) ? { lte: new Date(toDate.getTime() + 86399999) } : {}
    };
  }
  if (search) {
    where.OR = [
      { action: { contains: search } },
      { entity: { contains: search } },
      { entityId: { contains: search } },
      { actor: { name: { contains: search } } },
      { actor: { username: { contains: search } } }
    ];
  }
  const [logs, total, actionRows, entityRows, actors] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { at: "desc" },
      take: limit,
      include: { actor: { select: { name: true, username: true } } }
    }),
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      distinct: ["action"],
      select: { action: true },
      orderBy: { action: "asc" }
    }),
    prisma.auditLog.findMany({
      distinct: ["entity"],
      select: { entity: true },
      orderBy: { entity: "asc" }
    }),
    prisma.user.findMany({
      where: { auditLogs: { some: {} } },
      select: { id: true, name: true, username: true },
      orderBy: { name: "asc" }
    })
  ]);
  res.json({
    logs: logs.map((l) => ({
      id: l.id,
      actorName: l.actor.name,
      actorUsername: l.actor.username,
      action: l.action,
      entity: l.entity,
      entityId: l.entityId,
      diff: l.diff,
      summary: summarizeAudit(l.action, l.diff),
      at: l.at.toISOString()
    })),
    total,
    facets: {
      actions: actionRows.map((row) => row.action),
      entities: entityRows.map((row) => row.entity),
      actors
    }
  });
});

// server/modules/users/users.routes.ts
import { Router as Router8 } from "express";
var usersRouter = Router8();
usersRouter.use(requireAuth, requireRole("admin"));
usersRouter.get("/", async (_req, res) => {
  const now = /* @__PURE__ */ new Date();
  const users = await prisma.user.findMany({
    orderBy: [{ role: "asc" }, { name: "asc" }],
    select: {
      id: true,
      username: true,
      name: true,
      email: true,
      role: true,
      active: true,
      createdAt: true,
      _count: {
        select: {
          orders: true,
          refreshTokens: { where: { revokedAt: null, expiresAt: { gt: now } } }
        }
      }
    }
  });
  res.json({
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      name: u.name,
      email: u.email,
      role: u.role,
      active: u.active,
      createdAt: u.createdAt.toISOString(),
      orderCount: u._count.orders,
      activeDeviceCount: u._count.refreshTokens
    }))
  });
});
usersRouter.post("/", async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid user payload" });
    return;
  }
  try {
    const passwordHash = await hashPassword(parsed.data.password);
    const created = await prisma.user.create({
      data: {
        username: parsed.data.username,
        passwordHash,
        name: parsed.data.name,
        email: parsed.data.email ?? null,
        role: parsed.data.role,
        active: parsed.data.active
      },
      select: { id: true, username: true, name: true, email: true, role: true, active: true, createdAt: true }
    });
    await writeAuditLog({
      actorId: req.user.id,
      action: "USER_CREATED",
      entity: "User",
      entityId: created.id,
      diff: { username: created.username, name: created.name, role: created.role, active: created.active }
    });
    res.status(201).json({
      user: { ...created, createdAt: created.createdAt.toISOString(), orderCount: 0, activeDeviceCount: 0 }
    });
  } catch (err) {
    if (typeof err === "object" && err && "code" in err && err.code === "P2002") {
      res.status(409).json({ error: "Username already exists" });
      return;
    }
    throw err;
  }
});
usersRouter.patch("/:id", async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid user update" });
    return;
  }
  if (id === req.user.id && (parsed.data.active === false || parsed.data.role !== void 0 && parsed.data.role !== "admin")) {
    res.status(400).json({ error: "You cannot deactivate or demote your own admin account" });
    return;
  }
  const data = {};
  if (parsed.data.name !== void 0) data.name = parsed.data.name;
  if (parsed.data.email !== void 0) data.email = parsed.data.email;
  if (parsed.data.role !== void 0) data.role = parsed.data.role;
  if (parsed.data.active !== void 0) data.active = parsed.data.active;
  if (parsed.data.password !== void 0) data.passwordHash = await hashPassword(parsed.data.password);
  const updated = await prisma.user.update({
    where: { id },
    data,
    select: { id: true, username: true, name: true, email: true, role: true, active: true, createdAt: true }
  });
  if (parsed.data.active === false) {
    await prisma.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: /* @__PURE__ */ new Date() }
    });
  }
  await writeAuditLog({
    actorId: req.user.id,
    action: "USER_UPDATED",
    entity: "User",
    entityId: id,
    diff: {
      before: { name: existing.name, role: existing.role, active: existing.active },
      after: {
        ...parsed.data.name !== void 0 ? { name: parsed.data.name } : {},
        ...parsed.data.role !== void 0 ? { role: parsed.data.role } : {},
        ...parsed.data.active !== void 0 ? { active: parsed.data.active } : {},
        ...parsed.data.password !== void 0 ? { passwordReset: true } : {}
      }
    }
  });
  res.json({ user: { ...updated, createdAt: updated.createdAt.toISOString() } });
});
usersRouter.post("/:id/revoke-devices", async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  const [result] = await prisma.$transaction([
    prisma.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: /* @__PURE__ */ new Date() }
    }),
    prisma.pushSubscription.deleteMany({
      where: { userId: id }
    })
  ]);
  await writeAuditLog({
    actorId: req.user.id,
    action: "DEVICES_REVOKED",
    entity: "User",
    entityId: id,
    diff: { revokedCount: result.count }
  });
  res.json({ revokedCount: result.count });
});

// server/app.ts
function createApp(options) {
  const app = express();
  const appOrigin = process.env.APP_ORIGIN || "http://localhost:3000";
  app.set("trust proxy", 1);
  app.use(compression());
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const host = req.get("host");
    const sameHostOrigins = host ? [`https://${host}`, `http://${host}`] : [];
    if (origin && (origin === appOrigin || sameHostOrigins.includes(origin))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,Idempotency-Key");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, time: (/* @__PURE__ */ new Date()).toISOString() });
  });
  app.use("/api/auth", authRouter);
  app.use("/api", itemsRouter);
  app.use("/api/orders", ordersRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/reports", reportsRouter);
  app.use("/api/push", pushRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api", settingsRouter);
  if (options?.viteMiddleware) {
    app.use(options.viteMiddleware);
  } else {
    const distDir = join(process.cwd(), "dist");
    if (existsSync(distDir)) {
      app.use("/assets", express.static(join(distDir, "assets"), { immutable: true, maxAge: "1y" }));
      app.use(express.static(distDir));
      app.get("*", (req, res, next) => {
        if (req.path.startsWith("/api/")) return next();
        res.sendFile(join(distDir, "index.html"));
      });
    }
  }
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}

// server/vercel.ts
var vercel_default = createApp();
export {
  vercel_default as default
};
