/**
 * Express & Socket.IO HTTP Application Server
 */

import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';

import fs from 'node:fs';
import auth from './auth.js';
import users from './users.js';
import rooms, { activeRooms } from './rooms.js';
import database from './database.js';
import {
  setupSocketServer,
  broadcastLobbyRoomCreated,
  broadcastLobbyRoomUpdated,
  broadcastRoomState,
  disconnectBannedUser,
  getUserPresence,
  sendFriendInviteToUser,
  forceCloseRoom
} from './socket.js';
import { GAME_INFO, GAME_TYPES } from '../shared/constants.js';
import { validateUsername, validateEmail, validatePassword, validateRoomCode, validateGameType } from '../shared/validation.js';
import { GAME_ASSETS_SPEC, validateAssetKey, getExpectedTotalCount } from '../shared/game-assets-spec.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLIENT_DIR = path.join(__dirname, '..', 'client');
const SHARED_DIR = path.join(__dirname, '..', 'shared');
const UPLOADS_DIR = path.join(CLIENT_DIR, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const server = http.createServer(app);

// Setup Socket.IO
const io = setupSocketServer(server);

const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps, curl, server-to-server)
    if (!origin) return callback(null, true);
    if (process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*') {
      const allowed = process.env.CORS_ORIGIN.split(',').map(s => s.trim());
      if (allowed.includes(origin)) return callback(null, true);
      return callback(null, false);
    }
    // Allow any origin reflecting it back for credentials support
    return callback(null, true);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  credentials: true
};

// Middleware
app.use(cors(corsOptions));

// Zero-dependency Gzip Compression Middleware (shrinks HTML/JS/CSS/JSON by ~70-80%)
const COMPRESSIBLE_RE = /^(text\/|application\/(javascript|json|xml)|image\/svg\+xml)/i;
app.use((req, res, next) => {
  if (req.method === 'HEAD' || req.url.startsWith('/socket.io/')) return next();
  const accept = String(req.headers['accept-encoding'] || '');
  if (!accept.includes('gzip')) return next();

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  let decided = false;
  let ended = false;
  let gzipStream = null;

  const shouldCompress = () => {
    if (res.statusCode === 204 || res.statusCode === 206 || res.statusCode === 304 || res.headersSent) return false;
    if (res.getHeader('Content-Encoding')) return false;
    const ct = String(res.getHeader('Content-Type') || '');
    if (!COMPRESSIBLE_RE.test(ct)) return false;
    const cl = Number(res.getHeader('Content-Length'));
    if (Number.isFinite(cl) && cl > 0 && cl < 1024) return false;
    return true;
  };

  const initGzip = () => {
    res.removeHeader('Content-Length');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    gzipStream = zlib.createGzip({ level: 5 });
    gzipStream.on('data', (c) => {
      if (!res.destroyed) origWrite(c);
    });
    // Critical: forward gzip backpressure drain to res so fs.ReadStream.pipe(res) never stalls on files >16KB
    gzipStream.on('drain', () => {
      if (!res.destroyed) res.emit('drain');
    });
    gzipStream.on('end', () => {
      if (!res.destroyed) origEnd();
    });
    gzipStream.on('error', () => {
      if (!res.destroyed) origEnd();
    });
    res.on('close', () => {
      if (gzipStream && !gzipStream.destroyed) gzipStream.destroy();
    });
  };

  res.write = function (chunk, encoding, cb) {
    if (typeof encoding === 'function') { cb = encoding; encoding = undefined; }
    if (!decided) {
      decided = true;
      if (shouldCompress()) initGzip();
    }
    if (gzipStream) {
      return encoding ? gzipStream.write(chunk, encoding, cb) : gzipStream.write(chunk, cb);
    }
    return encoding ? origWrite(chunk, encoding, cb) : origWrite(chunk, cb);
  };

  res.end = function (chunk, encoding, cb) {
    if (ended) return res;
    ended = true;
    if (typeof chunk === 'function') { cb = chunk; chunk = undefined; encoding = undefined; }
    if (typeof encoding === 'function') { cb = encoding; encoding = undefined; }

    if (!decided) {
      decided = true;
      if (chunk !== undefined && chunk !== null && shouldCompress()) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), encoding);
        if (buf.length >= 1024) {
          const compressed = zlib.gzipSync(buf, { level: 5 });
          res.removeHeader('Content-Length');
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Length', compressed.length);
          return origEnd(compressed, cb);
        }
      }
      return encoding ? origEnd(chunk, encoding, cb) : origEnd(chunk, cb);
    }

    if (gzipStream) {
      if (cb) gzipStream.once('end', cb);
      if (chunk !== undefined && chunk !== null) {
        return encoding ? gzipStream.end(chunk, encoding) : gzipStream.end(chunk);
      }
      return gzipStream.end();
    }
    return encoding ? origEnd(chunk, encoding, cb) : origEnd(chunk, cb);
  };

  next();
});

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Health Check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', activeRooms: activeRooms.size, uptimeSec: Math.floor(process.uptime()) });
});

// Serve uploads directory, client static files & shared directory with smart caching & ETags
app.use('/uploads', express.static(UPLOADS_DIR, { etag: true, maxAge: '7d', immutable: false }));
app.use('/shared', express.static(SHARED_DIR, { etag: true, maxAge: 0, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
app.use(express.static(CLIENT_DIR, {
  extensions: ['html'],
  etag: true,
  maxAge: 0,
  setHeaders: (res, filePath) => {
    if (/\.(png|jpg|jpeg|webp|gif|woff2?|ico)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=604800');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

// Sliding-window Rate Limiter
const rateLimitBuckets = new Map();
function createRateLimiter({ windowMs = 60000, max = 30, keyPrefix = 'rl' } = {}) {
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    let timestamps = rateLimitBuckets.get(key) || [];
    timestamps = timestamps.filter(ts => now - ts < windowMs);
    if (timestamps.length >= max) {
      return res.status(429).json({
        error: 'Too many requests, please try again shortly',
        errorAr: 'محاولات كثيرة جداً، يرجى الانتظار قليلاً ثم المحاولة مرة أخرى'
      });
    }
    timestamps.push(now);
    rateLimitBuckets.set(key, timestamps);
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [key, list] of rateLimitBuckets.entries()) {
    const fresh = list.filter(ts => now - ts < 120000);
    if (fresh.length === 0) rateLimitBuckets.delete(key);
    else rateLimitBuckets.set(key, fresh);
  }
}, 60000).unref();

const authRateLimit = createRateLimiter({ windowMs: 60000, max: 30, keyPrefix: 'auth' });

// Helper to delete old uploaded avatar file for a user
function cleanupOldAvatarFile(avatarUrl) {
  if (!avatarUrl || typeof avatarUrl !== 'string' || !avatarUrl.startsWith('/uploads/avatars/')) return;
  try {
    const cleanPath = avatarUrl.split('?')[0].replace(/^\/uploads\//, '');
    const fullPath = path.join(UPLOADS_DIR, cleanPath);
    if (fullPath.startsWith(path.join(UPLOADS_DIR, 'avatars')) && fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  } catch (e) {
    // ignore cleanup errors
  }
}

// ==========================================
// REST API ROUTES
// ==========================================

// Register
app.post('/api/register', authRateLimit, async (req, res) => {
  try {
    const { username, email, password, confirmPassword, avatar } = req.body;

    const uVal = validateUsername(username);
    if (!uVal.valid) return res.status(400).json({ error: uVal.errorEn, errorAr: uVal.errorAr });

    const eVal = validateEmail(email);
    if (!eVal.valid) return res.status(400).json({ error: eVal.errorEn, errorAr: eVal.errorAr });

    const pVal = validatePassword(password);
    if (!pVal.valid) return res.status(400).json({ error: pVal.errorEn, errorAr: pVal.errorAr });

    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match', errorAr: 'كلمات المرور غير متطابقة' });
    }

    const user = await users.register({
      username: uVal.value,
      email: eVal.value,
      password: pVal.value,
      avatar: avatar || 'avatar1'
    });

    const token = auth.createSession(user.id);
    return res.status(201).json({ user: users.getUserProfile(user.id), token });
  } catch (err) {
    return res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

// Login
app.post('/api/login', authRateLimit, async (req, res) => {
  try {
    const { identifier, password } = req.body;
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Username/Email and password required', errorAr: 'البريد أو اسم المستخدم وكلمة المرور مطلوبة' });
    }

    const user = await users.authenticate({ identifier, password });
    const token = auth.createSession(user.id);
    return res.json({ user: users.getUserProfile(user.id), token });
  } catch (err) {
    return res.status(401).json({ error: err.message, errorAr: 'بيانات الدخول غير صحيحة' });
  }
});

// Guest Login
app.post('/api/guest', (req, res) => {
  try {
    const { nickname } = req.body;
    const user = users.createGuest(nickname);
    const token = auth.createSession(user.id);
    return res.json({ user: users.getUserProfile(user.id), token });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Current User Profile
app.get('/api/me', auth.middleware, (req, res) => {
  const profile = users.getUserProfile(req.user.id);
  res.json({ user: profile });
});

// Update Profile
app.put('/api/profile', auth.middleware, (req, res) => {
  try {
    const { username, avatar, preferences } = req.body;
    if (username !== undefined && username !== null) {
      const uVal = validateUsername(username);
      if (!uVal.valid) {
        return res.status(400).json({ error: uVal.errorEn, errorAr: uVal.errorAr });
      }
    }
    const prevUser = users.getUserById(req.user.id);
    if (avatar && prevUser?.avatar && prevUser.avatar !== avatar && !avatar.startsWith('/uploads/avatars/')) {
      cleanupOldAvatarFile(prevUser.avatar);
    }
    const updated = users.updateProfile(req.user.id, { username, avatar, preferences });
    res.json({ user: users.getUserProfile(updated.id) });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

// Upload custom profile avatar image (auto-cleans old avatar file)
app.post('/api/profile/avatar', auth.middleware, (req, res) => {
  try {
    const { dataUrl } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string') {
      return res.status(400).json({ error: 'Image data is required', errorAr: 'بيانات الصورة مطلوبة' });
    }
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return res.status(400).json({ error: 'Unsupported image format (PNG, JPG, WEBP, GIF only)', errorAr: 'صيغة الصورة غير مدعومة (PNG, JPG, WEBP, GIF فقط)' });
    }
    const mime = match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 2 * 1024 * 1024) {
      return res.status(400).json({ error: 'Image too large (max 2MB)', errorAr: 'حجم الصورة كبير جداً (الحد الأقصى 2 ميجابايت)' });
    }

    const prevUser = users.getUserById(req.user.id);
    const ext = mime === 'image/jpeg' || mime === 'image/jpg' ? 'jpg' : mime.split('/')[1];
    const avatarsDir = path.join(UPLOADS_DIR, 'avatars');
    if (!fs.existsSync(avatarsDir)) {
      fs.mkdirSync(avatarsDir, { recursive: true });
    }
    const safeId = String(req.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = `${safeId}_${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(avatarsDir, fileName), buffer);

    if (prevUser?.avatar) {
      cleanupOldAvatarFile(prevUser.avatar);
    }

    const avatarUrl = `/uploads/avatars/${fileName}`;
    const updated = users.updateProfile(req.user.id, { avatar: avatarUrl });
    res.json({ avatar: avatarUrl, user: users.getUserProfile(updated.id) });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

// Change account password
app.put('/api/profile/password', auth.middleware, async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body || {};
    if (!currentPassword) {
      return res.status(400).json({ error: 'Current password is required', errorAr: 'كلمة المرور الحالية مطلوبة' });
    }
    const pVal = validatePassword(newPassword);
    if (!pVal.valid) {
      return res.status(400).json({ error: pVal.errorEn, errorAr: pVal.errorAr });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'New passwords do not match', errorAr: 'كلمتا المرور الجديدتان غير متطابقتين' });
    }
    await users.changePassword(req.user.id, { currentPassword, newPassword: pVal.value });
    res.json({ success: true, message: 'Password updated successfully', messageAr: 'تم تحديث كلمة المرور بنجاح' });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

// Games metadata
app.get('/api/games', (req, res) => {
  res.json({ games: GAME_INFO });
});

// List Open Public Rooms
app.get('/api/rooms', (req, res) => {
  const list = rooms.listPublicRooms();
  res.json({ rooms: list });
});

// Idempotent room creation cache (requestId -> { room: roomInfo, timestamp })
const processedRoomRequests = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of processedRoomRequests.entries()) {
    if (now - val.timestamp > 60000) {
      processedRoomRequests.delete(key);
    }
  }
}, 30000);

// Create Room
app.post('/api/rooms', auth.middleware, (req, res) => {
  const startTime = Date.now();
  const requestId = req.body.requestId || ('req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));

  try {
    const { gameType, maxPlayers, privacy, rules } = req.body;
    console.log(`[CREATE_ROOM_RECEIVED] requestId=${requestId} user=${req.user.username} (${req.user.id}) gameType=${gameType} maxPlayers=${maxPlayers} privacy=${privacy || 'public'}`);

    // Check idempotent deduplication for rapid re-sends
    if (requestId && processedRoomRequests.has(requestId)) {
      const cached = processedRoomRequests.get(requestId);
      const existing = rooms.getRoomById(cached.room.id);
      if (existing) {
        console.log(`[CREATE_ROOM_IDEMPOTENT_HIT] requestId=${requestId} roomId=${cached.room.id}`);
        return res.status(200).json({ success: true, room: existing.getPublicRoomInfo(), requestId });
      }
    }

    const gVal = validateGameType(gameType);
    if (!gVal.valid) {
      console.warn(`[CREATE_ROOM_ERROR] requestId=${requestId} validationError=${gVal.errorEn}`);
      return res.status(400).json({ error: gVal.errorEn, errorAr: gVal.errorAr, requestId });
    }

    const room = rooms.createRoom({
      hostUser: req.user,
      gameType: gVal.value,
      maxPlayers: Number(maxPlayers),
      privacy: privacy || 'public',
      rules: rules || {}
    });

    const roomInfo = room.getPublicRoomInfo();
    processedRoomRequests.set(requestId, { room: roomInfo, timestamp: Date.now() });

    broadcastLobbyRoomCreated(room);
    console.log(`[CREATE_ROOM_SUCCESS] requestId=${requestId} roomId=${room.id} code=${room.code} duration=${Date.now() - startTime}ms`);

    res.status(201).json({ success: true, room: roomInfo, requestId });
  } catch (err) {
    console.error(`[CREATE_ROOM_ERROR] requestId=${requestId} error=${err.message} duration=${Date.now() - startTime}ms`);
    res.status(400).json({ error: err.message, errorAr: err.message, requestId });
  }
});

// Get Room By ID or Code
app.get('/api/rooms/:idOrCode', auth.optionalMiddleware, (req, res) => {
  const param = req.params.idOrCode;
  let room = rooms.getRoomById(param);
  if (!room) {
    room = rooms.getRoomByCode(param);
  }

  if (!room) {
    return res.status(404).json({ error: 'Room not found', errorAr: 'الغرفة غير موجودة' });
  }

  res.json({ room: room.getPublicRoomInfo() });
});

// Join Room Check
app.post('/api/rooms/:idOrCode/join', auth.middleware, (req, res) => {
  const param = req.params.idOrCode;
  let room = rooms.getRoomById(param) || rooms.getRoomByCode(param);

  if (!room) {
    return res.status(404).json({ error: 'Room not found', errorAr: 'الغرفة غير موجودة' });
  }

  try {
    const player = room.addPlayer(req.user);
    broadcastRoomState(room);
    broadcastLobbyRoomUpdated(room);
    res.json({ success: true, room: room.getPublicRoomInfo(), player });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ==========================================
// ADMIN API ROUTES
// ==========================================

// Get users list (search, role, banned status)
app.get('/api/admin/users', auth.requirePermission('users.view'), (req, res) => {
  try {
    const { search = '', role = '', isBanned, limit = 100, offset = 0 } = req.query;
    const bannedVal = isBanned === 'true' ? true : isBanned === 'false' ? false : null;
    const parsedLimit = parseInt(limit, 10) || 100;
    const parsedOffset = parseInt(offset, 10) || 0;
    const userList = database.getAllUsers({ search, role, isBanned: bannedVal, limit: parsedLimit, offset: parsedOffset });
    const total = database.countUsers({ search, role, isBanned: bannedVal });
    const enriched = userList.map(u => ({
      ...u,
      totalPoints: database.getUserTotalScore(u.id),
      permissions: u.role === 'sub_admin' ? database.getAdminPermissions(u.id) : (u.role === 'super_admin' ? ['*'] : [])
    }));
    res.json({ users: enriched, total, limit: parsedLimit, offset: parsedOffset });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Ban user
app.post('/api/admin/users/:id/ban', auth.requirePermission('users.ban'), (req, res) => {
  try {
    const targetId = req.params.id;
    const targetUser = database.findUserById(targetId);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    if (targetUser.role === 'super_admin') {
      return res.status(403).json({ error: 'Cannot ban Super Admin', errorAr: 'لا يمكن حظر المدير الرئيسي' });
    }
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'Cannot ban yourself', errorAr: 'لا يمكنك حظر نفسك' });
    }
    if (req.user.role === 'sub_admin' && (targetUser.role === 'sub_admin' || targetUser.role === 'super_admin')) {
      return res.status(403).json({ error: 'Sub-admins cannot ban other admins', errorAr: 'المدير الفرعي لا يملك صلاحية حظر مديرين آخرين' });
    }

    const { reason = 'Violation of platform rules' } = req.body;
    database.banUser(targetId, { reason, bannedBy: req.user.username });
    auth.destroyUserSessions(targetId);
    disconnectBannedUser(targetId, reason);

    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'ban_user',
      targetType: 'user',
      targetId,
      details: { reason, targetUsername: targetUser.username }
    });

    res.json({ success: true, message: 'User banned successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Unban user
app.post('/api/admin/users/:id/unban', auth.requirePermission('users.unban'), (req, res) => {
  try {
    const targetId = req.params.id;
    const targetUser = database.findUserById(targetId);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });

    database.unbanUser(targetId);
    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'unban_user',
      targetType: 'user',
      targetId,
      details: { targetUsername: targetUser.username }
    });

    res.json({ success: true, message: 'User unbanned successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete user
app.delete('/api/admin/users/:id', auth.requirePermission('users.delete'), (req, res) => {
  try {
    const targetId = req.params.id;
    const targetUser = database.findUserById(targetId);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    if (targetUser.role === 'super_admin') {
      return res.status(403).json({ error: 'Cannot delete Super Admin', errorAr: 'لا يمكن حذف المدير الرئيسي' });
    }
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'Cannot delete yourself', errorAr: 'لا يمكنك حذف حسابك بنفسك' });
    }
    if (req.user.role === 'sub_admin' && (targetUser.role === 'sub_admin' || targetUser.role === 'super_admin')) {
      return res.status(403).json({ error: 'Sub-admins cannot delete other admins', errorAr: 'المدير الفرعي لا يملك صلاحية حذف مديرين آخرين' });
    }

    auth.destroyUserSessions(targetId);
    disconnectBannedUser(targetId, 'Account deleted');
    database.deleteUser(targetId);

    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'delete_user',
      targetType: 'user',
      targetId,
      details: { deletedUsername: targetUser.username, deletedRole: targetUser.role }
    });

    res.json({ success: true, message: 'User deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Sub-admins Management (Super Admin Exclusive)
app.get('/api/admin/sub-admins', auth.requireSuperAdmin, (req, res) => {
  try {
    const subAdmins = database.getAllUsers({ role: 'sub_admin' }).map(u => ({
      ...u,
      permissions: database.getAdminPermissions(u.id)
    }));
    res.json({ subAdmins });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/sub-admins/:id/promote', auth.requireSuperAdmin, (req, res) => {
  try {
    const targetId = req.params.id;
    const targetUser = database.findUserById(targetId);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    if (targetUser.role === 'super_admin') return res.status(400).json({ error: 'Already super admin' });

    database.updateUserRole(targetId, 'sub_admin');
    const { permissions = [] } = req.body;
    database.setAdminPermissions(targetId, permissions, req.user.username);

    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'promote_sub_admin',
      targetType: 'user',
      targetId,
      details: { username: targetUser.username, initialPermissions: permissions }
    });

    res.json({ success: true, user: database.findUserById(targetId), permissions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/sub-admins/:id/permissions', auth.requireSuperAdmin, (req, res) => {
  try {
    const targetId = req.params.id;
    const targetUser = database.findUserById(targetId);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    if (targetUser.role !== 'sub_admin') {
      return res.status(400).json({ error: 'Target is not a sub admin' });
    }

    const { permissions = [] } = req.body;
    const updated = database.setAdminPermissions(targetId, permissions, req.user.username);

    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'update_permissions',
      targetType: 'user',
      targetId,
      details: { username: targetUser.username, permissions }
    });

    res.json({ success: true, permissions: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/sub-admins/:id/demote', auth.requireSuperAdmin, (req, res) => {
  try {
    const targetId = req.params.id;
    const targetUser = database.findUserById(targetId);
    if (!targetUser) return res.status(404).json({ error: 'User not found' });

    database.updateUserRole(targetId, 'user');
    database.setAdminPermissions(targetId, [], req.user.username);

    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'demote_sub_admin',
      targetType: 'user',
      targetId,
      details: { username: targetUser.username }
    });

    res.json({ success: true, message: 'Sub admin revoked to regular user' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Audit Logs
app.get('/api/admin/audit-logs', auth.requirePermission('audit.view'), (req, res) => {
  try {
    const logs = database.getAdminAuditLogs({ limit: parseInt(req.query.limit, 10) || 100, offset: parseInt(req.query.offset, 10) || 0 });
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin Skins Management
app.get('/api/admin/skins', auth.requirePermission('skins.view'), (req, res) => {
  try {
    const skins = database.getAllSkins();
    res.json({ skins });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/skins', auth.requirePermission('skins.create'), (req, res) => {
  try {
    const { id, gameType, name, description, price, status = 'published', previewUrl, configJson } = req.body;
    if (!gameType || !name) {
      return res.status(400).json({ error: 'Game type and name are required', errorAr: 'نوع اللعبة واسم السكن مطلوبان' });
    }
    if (!GAME_TYPES[gameType.toUpperCase()]) {
      return res.status(400).json({ error: 'Invalid game type', errorAr: 'نوع اللعبة غير مدعوم' });
    }

    const skin = database.createSkin({
      id,
      gameType,
      name,
      description,
      price: Math.max(0, parseInt(price, 10) || 0),
      status,
      previewUrl,
      configJson,
      createdBy: req.user.username
    });

    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'create_skin',
      targetType: 'skin',
      targetId: skin.id,
      details: { name: skin.name, gameType: skin.gameType, price: skin.price }
    });

    res.status(201).json({ success: true, skin });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/skins/:id', auth.requireAdmin, (req, res) => {
  try {
    const skinId = req.params.id;
    const skin = database.getSkinById(skinId);
    if (!skin) return res.status(404).json({ error: 'Skin not found' });

    // Check specific permissions if sub-admin
    if (req.user.role === 'sub_admin') {
      if (req.body.price !== undefined && !database.hasPermission(req.user.id, 'skins.set_price')) {
        return res.status(403).json({ error: 'Forbidden: Missing skins.set_price permission' });
      }
      if (req.body.status !== undefined) {
        if (req.body.status === 'published' && !database.hasPermission(req.user.id, 'skins.publish')) {
          return res.status(403).json({ error: 'Forbidden: Missing skins.publish permission' });
        }
        if (req.body.status === 'draft' && !database.hasPermission(req.user.id, 'skins.unpublish')) {
          return res.status(403).json({ error: 'Forbidden: Missing skins.unpublish permission' });
        }
      }
      if ((req.body.name || req.body.description || req.body.previewUrl) && !database.hasPermission(req.user.id, 'skins.edit')) {
        return res.status(403).json({ error: 'Forbidden: Missing skins.edit permission' });
      }
    }

    const updated = database.updateSkin(skinId, req.body);
    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'update_skin',
      targetType: 'skin',
      targetId: skinId,
      details: req.body
    });

    res.json({ success: true, skin: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/skins/:id', auth.requirePermission('skins.delete'), (req, res) => {
  try {
    const skinId = req.params.id;
    const skin = database.getSkinById(skinId);
    if (!skin) return res.status(404).json({ error: 'Skin not found' });

    database.deleteSkin(skinId);
    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'delete_skin',
      targetType: 'skin',
      targetId: skinId,
      details: { name: skin.name, gameType: skin.gameType }
    });

    res.json({ success: true, message: 'Skin deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// BUNDLE EDITOR & ASSET MANAGEMENT API
// ==========================================

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/svg+xml': '.svg'
};

function validateImageBuffer(buffer, mimeType) {
  if (!buffer || buffer.length < 4) return false;
  if (mimeType === 'image/png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
  }
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
    return buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
  }
  if (mimeType === 'image/webp') {
    return buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (mimeType === 'image/svg+xml') {
    const text = buffer.subarray(0, 2048).toString('utf8');
    return text.includes('<svg') || text.includes('<?xml');
  }
  return false;
}

// Get bundle details and completeness
app.get('/api/admin/bundles/:id', auth.requirePermission('skins.view'), (req, res) => {
  try {
    const skin = database.getSkinById(req.params.id);
    if (!skin) return res.status(404).json({ error: 'Bundle not found', errorAr: 'الحزمة غير موجودة' });

    const spec = GAME_ASSETS_SPEC[skin.gameType] || { items: [] };
    const totalRequired = spec.items.length;
    const assets = skin.assets || {};
    const uploadedKeys = Object.keys(assets);
    const uploadedCount = uploadedKeys.length;
    const missingItems = spec.items.filter(item => !assets[item.key]);

    res.json({
      bundle: skin,
      spec,
      stats: {
        totalRequired,
        uploadedCount,
        missingCount: missingItems.length,
        isComplete: uploadedCount >= totalRequired && totalRequired > 0,
        percent: totalRequired > 0 ? Math.round((uploadedCount / totalRequired) * 100) : 0
      },
      missingItems
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Upload individual asset for bundle item
app.post('/api/admin/bundles/:id/asset', auth.requireAdmin, (req, res) => {
  try {
    // Check permission
    if (req.user.role === 'sub_admin' && !database.hasPermission(req.user.id, 'skins.edit') && !database.hasPermission(req.user.id, 'skins.create')) {
      return res.status(403).json({ error: 'Forbidden: Missing skins.edit permission', errorAr: 'ليس لديك صلاحية تعديل الحزم' });
    }

    const bundleId = req.params.id;
    const skin = database.getSkinById(bundleId);
    if (!skin) return res.status(404).json({ error: 'Bundle not found', errorAr: 'الحزمة غير موجودة' });

    const { itemKey, imageBase64, mimeType } = req.body;
    if (!itemKey) {
      return res.status(400).json({ error: 'itemKey is required', errorAr: 'مفتاح العنصر مطلوب' });
    }

    // Validate itemKey against authoritative spec
    const keyValidation = validateAssetKey(skin.gameType, itemKey);
    if (!keyValidation.valid) {
      return res.status(400).json({ error: keyValidation.error, errorAr: 'مفتاح العنصر غير صالح للعبة المختارة' });
    }

    if (!mimeType || !MIME_TO_EXT[mimeType]) {
      return res.status(400).json({ error: 'Unsupported image type. Use PNG, JPG, WebP, or SVG', errorAr: 'صيغة الصورة غير مدعومة. يرجى استخدام PNG أو JPG أو WebP أو SVG' });
    }

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ error: 'imageBase64 is required', errorAr: 'بيانات الصورة مطلوبة' });
    }

    const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');

    // Size limit: 5MB
    if (buffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({ error: 'Image exceeds 5MB size limit', errorAr: 'حجم الصورة يتجاوز الحد الأقصى (5 ميجابايت)' });
    }

    // Format & security validation
    if (!validateImageBuffer(buffer, mimeType)) {
      return res.status(400).json({ error: 'Corrupt or disallowed image file format', errorAr: 'الملف غير صالح أو لا يطابق صيغة الصورة المصرح بها' });
    }

    const bundleDir = path.join(UPLOADS_DIR, 'skins', bundleId);
    if (!fs.existsSync(bundleDir)) {
      fs.mkdirSync(bundleDir, { recursive: true });
    }

    const ext = MIME_TO_EXT[mimeType];
    const filename = `${itemKey}${ext}`;
    const filePath = path.join(bundleDir, filename);

    // Clean up any old files with different extensions for this item
    for (const testExt of Object.values(MIME_TO_EXT)) {
      const oldPath = path.join(bundleDir, `${itemKey}${testExt}`);
      if (fs.existsSync(oldPath) && oldPath !== filePath) {
        try { fs.unlinkSync(oldPath); } catch (e) {}
      }
    }

    fs.writeFileSync(filePath, buffer);

    const assetUrl = `/uploads/skins/${bundleId}/${filename}`;
    const updatedSkin = database.setSkinAsset(bundleId, itemKey, assetUrl);

    // If bundle doesn't have a previewUrl yet, use first uploaded card/piece as bundle preview!
    if (!updatedSkin.previewUrl || updatedSkin.previewUrl.startsWith('/assets/skins/')) {
      database.updateSkin(bundleId, { previewUrl: assetUrl });
    }

    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'upload_bundle_asset',
      targetType: 'skin',
      targetId: bundleId,
      details: { itemKey, assetUrl, size: buffer.length }
    });

    const spec = GAME_ASSETS_SPEC[skin.gameType] || { items: [] };
    const uploadedCount = Object.keys(updatedSkin.assets || {}).length;

    res.json({
      success: true,
      itemKey,
      assetUrl,
      skin: updatedSkin,
      stats: {
        totalRequired: spec.items.length,
        uploadedCount,
        isComplete: uploadedCount >= spec.items.length
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete individual asset from bundle
app.delete('/api/admin/bundles/:id/asset/:itemKey', auth.requireAdmin, (req, res) => {
  try {
    if (req.user.role === 'sub_admin' && !database.hasPermission(req.user.id, 'skins.edit')) {
      return res.status(403).json({ error: 'Forbidden: Missing skins.edit permission', errorAr: 'ليس لديك صلاحية تعديل الحزم' });
    }

    const bundleId = req.params.id;
    const itemKey = req.params.itemKey;
    const skin = database.getSkinById(bundleId);
    if (!skin) return res.status(404).json({ error: 'Bundle not found', errorAr: 'الحزمة غير موجودة' });

    const bundleDir = path.join(UPLOADS_DIR, 'skins', bundleId);
    for (const ext of Object.values(MIME_TO_EXT)) {
      const p = path.join(bundleDir, `${itemKey}${ext}`);
      if (fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch (e) {}
      }
    }

    const updatedSkin = database.deleteSkinAsset(bundleId, itemKey);

    database.recordAdminAudit({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'delete_bundle_asset',
      targetType: 'skin',
      targetId: bundleId,
      details: { itemKey }
    });

    const spec = GAME_ASSETS_SPEC[skin.gameType] || { items: [] };
    const uploadedCount = Object.keys(updatedSkin.assets || {}).length;

    res.json({
      success: true,
      itemKey,
      skin: updatedSkin,
      stats: {
        totalRequired: spec.items.length,
        uploadedCount,
        isComplete: uploadedCount >= spec.items.length
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Public single skin / bundle details endpoint for game renderers and store
app.get('/api/skins/:id', (req, res) => {
  try {
    const skin = database.getSkinById(req.params.id);
    if (!skin) return res.status(404).json({ error: 'Skin not found', errorAr: 'السكن غير موجود' });
    res.json({ skin });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Preview bundle details for Store modal (public / all players)
app.get('/api/store/bundles/:id/preview', (req, res) => {
  try {
    const skin = database.getSkinById(req.params.id);
    if (!skin) return res.status(404).json({ error: 'Skin not found', errorAr: 'السكن غير موجود' });

    const spec = GAME_ASSETS_SPEC[skin.gameType] || { items: [] };
    const assets = skin.assets || {};
    const items = spec.items.map(item => ({
      key: item.key,
      nameAr: item.nameAr,
      nameEn: item.nameEn,
      category: item.category,
      symbol: item.symbol || null,
      color: item.color || null,
      hasCustomAsset: Boolean(assets[item.key]),
      assetUrl: assets[item.key] || null
    }));

    res.json({
      bundle: skin,
      gameType: skin.gameType,
      items,
      stats: {
        totalRequired: spec.items.length,
        uploadedCount: Object.keys(assets).length
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// STORE & SKINS API ROUTES
// ==========================================

// List published skins in store
app.get('/api/store/skins', auth.optionalMiddleware, (req, res) => {
  try {
    const { gameType } = req.query;
    const allSkins = database.getAllSkins({ gameType: gameType || null, status: 'published' });
    let ownedSkinIds = new Set();
    let currentPrefs = {};

    if (req.user) {
      const owned = database.getUserOwnedSkins(req.user.id);
      ownedSkinIds = new Set(owned.map(s => s.id));
      currentPrefs = req.user.preferences?.gameSkins || {};
    }

    const skins = allSkins.map(s => ({
      ...s,
      isOwned: ownedSkinIds.has(s.id),
      isEquipped: currentPrefs[s.gameType] === s.id
    }));

    res.json({ skins });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get user owned skins
app.get('/api/store/my-skins', auth.middleware, (req, res) => {
  try {
    const { gameType } = req.query;
    const owned = database.getUserOwnedSkins(req.user.id, gameType || null);
    const currentPrefs = req.user.preferences?.gameSkins || {};
    res.json({
      skins: owned.map(s => ({
        ...s,
        isEquipped: currentPrefs[s.gameType] === s.id
      }))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Buy skin or acquire free bundle
app.post('/api/store/buy/:id', auth.middleware, (req, res) => {
  try {
    const skinId = req.params.id;
    const result = database.purchaseSkin(req.user.id, skinId);
    const isFree = result.isFree || (result.skin && result.skin.price === 0);
    res.json({
      success: true,
      isFree,
      message: isFree ? 'تم الحصول على الحزمة المجانية بنجاح!' : 'تم شراء السكن بنجاح!',
      messageEn: isFree ? 'Free skin bundle acquired successfully!' : 'Skin purchased successfully!',
      messageAr: isFree ? 'تم الحصول على الحزمة المجانية بنجاح!' : 'تم شراء السكن بنجاح!',
      skin: result.skin,
      newBalance: result.balanceAfter,
      transactionId: result.transactionId
    });
  } catch (err) {
    const errorArMap = {
      'User already owns this skin': 'أنت تمتلك هذه الحزمة بالفعل',
      'Only registered users can purchase skins': 'يجب تسجيل الدخول بحساب مسجل للحصول على السكنات',
      'Skin not found': 'الحزمة المطلوبة غير موجودة',
      'Skin is not available for purchase': 'هذه الحزمة غير متاحة حالياً',
      'Invalid skin price': 'سعر الحزمة غير صالح'
    };
    const errorAr = errorArMap[err.message] || (err.message.includes('Insufficient') ? 'رصيد نقاطك غير كافٍ لإتمام عملية الشراء' : err.message);
    res.status(400).json({ error: err.message, errorAr });
  }
});

// Equip skin
app.post('/api/store/equip', auth.middleware, (req, res) => {
  try {
    const { gameType, skinId } = req.body;
    if (!gameType || !skinId) {
      return res.status(400).json({ error: 'gameType and skinId required' });
    }

    if (skinId !== 'default' && !database.hasUserSkin(req.user.id, skinId)) {
      return res.status(403).json({ error: 'You do not own this skin', errorAr: 'أنت لا تملك هذا السكن' });
    }

    const profile = users.getUserProfile(req.user.id);
    const prefs = profile.preferences || {};
    prefs.gameSkins = prefs.gameSkins || {};
    prefs.gameSkins[gameType] = skinId;
    users.updateProfile(req.user.id, { preferences: prefs });

    res.json({ success: true, gameSkins: prefs.gameSkins });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Point transactions history
app.get('/api/store/transactions', auth.middleware, (req, res) => {
  try {
    const transactions = database.getUserPointTransactions(req.user.id, parseInt(req.query.limit, 10) || 50);
    res.json({ transactions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// QUICK EMOTES STORE & ADMIN ROUTES
// ==========================================
app.get('/api/store/emotes', (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const sessionUser = token ? auth.verifyToken(token) : null;
    const ownedIds = sessionUser ? database.getUserOwnedEmoteIds(sessionUser.id) : [];

    const list = database.getAllEmotes({ status: 'published' }).map(e => ({
      ...e,
      isOwned: e.price === 0 || ownedIds.includes(e.id)
    }));
    res.json({ emotes: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/store/emotes/:id/purchase', auth.middleware, (req, res) => {
  try {
    const result = database.purchaseEmote(req.user.id, req.params.id);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

app.get('/api/admin/emotes', auth.requirePermission('skins.view'), (req, res) => {
  try {
    res.json({ emotes: database.getAllEmotes() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/emotes', auth.requirePermission('skins.create'), (req, res) => {
  try {
    const { name, emoji, soundType = 'pop', price = 0, status = 'published' } = req.body || {};
    if (!name || !emoji) {
      return res.status(400).json({ error: 'Name and emoji are required', errorAr: 'الاسم والإيموجي مطلوبان' });
    }
    const created = database.createEmote({
      name: String(name).trim(),
      emoji: String(emoji).trim(),
      soundType: String(soundType || 'pop'),
      price: Math.max(0, parseInt(price, 10) || 0),
      status: status === 'draft' ? 'draft' : 'published',
      createdBy: req.user.username
    });
    database.logAdminAction({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'emote.create',
      targetType: 'emote',
      targetId: created.id,
      details: { name: created.name, emoji: created.emoji, price: created.price }
    });
    res.status(201).json({ emote: created });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

app.put('/api/admin/emotes/:id', auth.requirePermission('skins.edit'), (req, res) => {
  try {
    const updated = database.updateEmote(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Emote not found', errorAr: 'التفاعل غير موجود' });
    res.json({ emote: updated });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

app.delete('/api/admin/emotes/:id', auth.requirePermission('skins.delete'), (req, res) => {
  try {
    database.deleteEmote(req.params.id);
    database.logAdminAction({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'emote.delete',
      targetType: 'emote',
      targetId: req.params.id
    });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ==========================================
// FRIENDS & DIRECT INVITES ROUTES
// ==========================================
app.get('/api/friends', auth.middleware, (req, res) => {
  try {
    const friends = database.getFriends(req.user.id).map(f => {
      const presence = getUserPresence(f.id);
      return { ...f, ...presence };
    });
    const pendingRequests = database.getPendingFriendRequests(req.user.id);
    res.json({ friends, pendingRequests });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/friends/request', auth.middleware, (req, res) => {
  try {
    const { username } = req.body || {};
    if (!username || !String(username).trim()) {
      return res.status(400).json({ error: 'Username is required', errorAr: 'اسم المستخدم مطلوب' });
    }
    const target = database.findUserByUsername(String(username).trim());
    if (!target || target.isGuest) {
      return res.status(404).json({ error: 'User not found', errorAr: 'المستخدم غير موجود' });
    }
    const result = database.sendFriendRequest(req.user.id, target.id);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

app.post('/api/friends/respond', auth.middleware, (req, res) => {
  try {
    const { requestId, accept } = req.body || {};
    const result = database.respondFriendRequest(requestId, req.user.id, Boolean(accept));
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

app.delete('/api/friends/:friendId', auth.middleware, (req, res) => {
  try {
    database.removeFriend(req.user.id, req.params.friendId);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/friends/invite', auth.middleware, (req, res) => {
  try {
    const { friendId, roomCode } = req.body || {};
    if (!friendId || !roomCode) {
      return res.status(400).json({ error: 'friendId and roomCode required', errorAr: 'معرف الصديق ورمز الغرفة مطلوبان' });
    }
    if (!database.areFriends(req.user.id, friendId)) {
      return res.status(403).json({ error: 'You can only invite friends', errorAr: 'يمكنك دعوة الأصدقاء فقط' });
    }
    const room = rooms.getRoomByCode(String(roomCode).toUpperCase()) || rooms.getRoomById(roomCode);
    if (!room) {
      return res.status(404).json({ error: 'Room not found', errorAr: 'الغرفة غير موجودة' });
    }
    const delivered = sendFriendInviteToUser(friendId, {
      fromUserId: req.user.id,
      fromUsername: req.user.username,
      roomCode: room.code,
      roomId: room.id,
      gameType: room.gameType
    });
    res.json({ success: true, delivered });
  } catch (err) {
    res.status(400).json({ error: err.message, errorAr: err.message });
  }
});

// ==========================================
// ADMIN ACTIVE ROOMS MANAGEMENT ROUTES
// ==========================================
app.get('/api/admin/rooms', auth.requirePermission('users.view'), (req, res) => {
  try {
    const list = Array.from(activeRooms.values()).map(r => r.getPublicRoomInfo());
    res.json({ rooms: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/rooms/:roomId', auth.requirePermission('users.ban'), (req, res) => {
  try {
    const closed = forceCloseRoom(req.params.roomId, req.user.username);
    if (!closed) {
      return res.status(404).json({ error: 'Room not found', errorAr: 'الغرفة غير موجودة' });
    }
    database.logAdminAction({
      adminId: req.user.id,
      adminUsername: req.user.username,
      action: 'room.close',
      targetType: 'room',
      targetId: req.params.roomId,
      details: { code: closed.code, gameType: closed.gameType }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Fallback to client SPA / direct HTML
app.get('/store', (req, res) => {
  res.sendFile(path.join(CLIENT_DIR, 'store.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(CLIENT_DIR, 'admin.html'));
});

app.get('/admin.html', (req, res) => {
  res.sendFile(path.join(CLIENT_DIR, 'admin.html'));
});

app.get('/bundle-editor', (req, res) => {
  res.sendFile(path.join(CLIENT_DIR, 'bundle-editor.html'));
});

app.get('/bundle-editor.html', (req, res) => {
  res.sendFile(path.join(CLIENT_DIR, 'bundle-editor.html'));
});

app.get('/room/:idOrCode', (req, res) => {
  res.sendFile(path.join(CLIENT_DIR, 'room.html'));
});

app.get('*', (req, res) => {
  res.sendFile(path.join(CLIENT_DIR, 'index.html'));
});

// Start Server (supports PORT / SERVER_PORT and IP / HOST for Pterodactyl/Wispbyte/PaaS)
const PORT = parseInt(process.env.PORT || process.env.SERVER_PORT || '3000', 10);
const HOST = process.env.IP || process.env.HOST || '0.0.0.0';
server.listen(PORT, HOST, async () => {
  try {
    await users.initSuperAdmin();
    database.seedDefaultSkins();
  } catch (e) {
    console.error('Boot initialization error:', e);
  }
  console.log(`[Classic Games Server] Running on ${HOST}:${PORT}`);
});

export { app, server };
