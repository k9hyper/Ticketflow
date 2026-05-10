const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

let nodemailer = null;
try {
  nodemailer = require("nodemailer");
} catch (error) {
  nodemailer = null;
}

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, "data");
const DB_PATH = path.join(DATA_DIR, "ticketflow.db");
const SESSION_COOKIE = "ticketflow_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

loadEnvFile(path.join(ROOT_DIR, ".env"));
ensureDataDirectory();

const db = new DatabaseSync(DB_PATH);
const mailer = createMailer();

initializeDatabase();
seedUsers();

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    console.error("Unhandled server error", error);
    sendJson(response, 500, { error: "Internt serverfel." });
  });
});

server.listen(PORT, () => {
  console.log(`TicketFlow körs på http://localhost:${PORT}`);
});

async function handleRequest(request, response) {
  clearExpiredSessions();

  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);

  if (url.pathname.startsWith("/api/")) {
    await handleApiRequest(request, response, url);
    return;
  }

  serveStaticFile(url.pathname, response);
}

async function handleApiRequest(request, response, url) {
  const method = request.method || "GET";
  const pathname = url.pathname;
  const sessionUser = getSessionUser(request);

  if (method === "GET" && pathname === "/api/me") {
    if (!sessionUser) {
      sendJson(response, 401, { error: "Ingen aktiv session." });
      return;
    }

    sendJson(response, 200, { user: sanitizeUser(sessionUser) });
    return;
  }

  if (method === "POST" && pathname === "/api/login") {
    const body = await readJsonBody(request);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");

    const user = getUserByEmail(email);
    if (!user || !verifyPassword(password, user.password_hash, user.password_salt)) {
      sendJson(response, 401, { error: "Fel e-post eller lösenord." });
      return;
    }

    const sessionId = createSession(user.id);
    sendJson(
      response,
      200,
      { user: sanitizeUser(user) },
      {
        "Set-Cookie": buildSessionCookie(sessionId)
      }
    );
    return;
  }

  if (method === "POST" && pathname === "/api/logout") {
    const sessionId = getSessionIdFromRequest(request);
    if (sessionId) {
      deleteSession(sessionId);
    }

    sendJson(
      response,
      200,
      { ok: true },
      {
        "Set-Cookie": clearSessionCookie()
      }
    );
    return;
  }

  if (method === "POST" && pathname === "/api/tickets") {
    requireRole(sessionUser, "user", response);
    if (response.writableEnded) {
      return;
    }

    const body = await readJsonBody(request);
    const category = normalizeCategory(body.category);
    const subject = String(body.subject || "").trim();
    const description = String(body.description || "").trim();

    if (!category || !subject || !description) {
      sendJson(response, 400, { error: "Alla fält måste fyllas i." });
      return;
    }

    const ticket = createTicket(sessionUser, {
      category,
      subject,
      description
    });

    sendJson(response, 201, { ticket });
    return;
  }

  if (method === "POST" && pathname === "/api/admin/users") {
    requireRole(sessionUser, "admin", response);
    if (response.writableEnded) {
      return;
    }

    const body = await readJsonBody(request);
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const role = String(body.role || "user").trim();

    if (!name || !email || !password) {
      sendJson(response, 400, { error: "Namn, e-post och lösenord måste fyllas i." });
      return;
    }

    if (!email.includes("@")) {
      sendJson(response, 400, { error: "Ange en giltig e-postadress." });
      return;
    }

    if (password.length < 6) {
      sendJson(response, 400, { error: "Lösenordet måste vara minst 6 tecken." });
      return;
    }

    if (!["user", "admin"].includes(role)) {
      sendJson(response, 400, { error: "Ogiltig roll." });
      return;
    }

    if (getUserByEmail(email)) {
      sendJson(response, 409, { error: "Det finns redan en användare med den e-postadressen." });
      return;
    }

    const user = createUserAccount({ name, email, password, role });
    sendJson(response, 201, {
      message: `Användaren ${user.email} skapades.`,
      user: sanitizeUser(user)
    });
    return;
  }

  if (method === "GET" && pathname === "/api/admin/stats") {
    requireRole(sessionUser, "admin", response);
    if (response.writableEnded) {
      return;
    }

    sendJson(response, 200, { stats: getStats() });
    return;
  }

  if (method === "GET" && pathname === "/api/admin/tickets") {
    requireRole(sessionUser, "admin", response);
    if (response.writableEnded) {
      return;
    }

    const filters = {
      search: String(url.searchParams.get("search") || "").trim(),
      status: String(url.searchParams.get("status") || "Alla"),
      priority: String(url.searchParams.get("priority") || "Alla")
    };

    sendJson(response, 200, { tickets: listAdminTickets(filters) });
    return;
  }

  if (method === "POST" && pathname === "/api/admin/seed-demo") {
    requireRole(sessionUser, "admin", response);
    if (response.writableEnded) {
      return;
    }

    replaceTicketsWithDemo();
    sendJson(response, 200, {
      message: "Demoärenden laddades in.",
      stats: getStats(),
      tickets: listAdminTickets({ search: "", status: "Alla", priority: "Alla" })
    });
    return;
  }

  if (method === "DELETE" && pathname === "/api/admin/tickets") {
    requireRole(sessionUser, "admin", response);
    if (response.writableEnded) {
      return;
    }

    db.exec("DELETE FROM tickets");
    sendJson(response, 200, {
      message: "Alla tickets rensades.",
      stats: getStats(),
      tickets: []
    });
    return;
  }

  if (pathname.startsWith("/api/admin/tickets/")) {
    requireRole(sessionUser, "admin", response);
    if (response.writableEnded) {
      return;
    }

    const ticketCode = decodeURIComponent(pathname.split("/").pop());
    const ticket = getTicketByCode(ticketCode);

    if (!ticket) {
      sendJson(response, 404, { error: "Ticket hittades inte." });
      return;
    }

    if (method === "PATCH") {
      const body = await readJsonBody(request);
      const nextStatus = body.status ? normalizeStatus(body.status) : ticket.status;
      const nextPriority = body.priority ? normalizePriority(body.priority) : ticket.priority;

      const updatedTicket = updateTicket(ticketCode, {
        status: nextStatus,
        priority: nextPriority
      });

      let email = null;
      if (ticket.status !== "Lost" && updatedTicket.status === "Lost") {
        email = await sendResolvedEmail(updatedTicket);
      }

      sendJson(response, 200, {
        ticket: updatedTicket,
        email
      });
      return;
    }

    if (method === "DELETE") {
      deleteTicket(ticketCode);
      sendJson(response, 200, { ok: true });
      return;
    }
  }

  sendJson(response, 404, { error: "API-rutt hittades inte." });
}

function serveStaticFile(pathname, response) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const allowedFiles = new Set(["/index.html", "/styles.css", "/app.js"]);

  if (!allowedFiles.has(safePath)) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Sidan hittades inte.");
    return;
  }

  const filePath = path.join(ROOT_DIR, safePath.slice(1));
  fs.readFile(filePath, (error, data) => {
    if (error) {
      response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Kunde inte läsa filen.");
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      "Content-Type": contentTypes[extension] || "application/octet-stream"
    });
    response.end(data);
  });
}

function initializeDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE,
      created_by_user_id INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      created_by_email TEXT NOT NULL,
      category TEXT NOT NULL,
      priority TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT,
      FOREIGN KEY(created_by_user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
}

function seedUsers() {
  const demoUsers = [
    { name: "Anna Elev", email: "elev@skola.se", password: "elev123", role: "user" },
    { name: "Leo Student", email: "leo@skola.se", password: "elev123", role: "user" },
    { name: "Oliver Kruse", email: "okruse45@gmail.com", password: "oliver123", role: "user" },
    { name: "Support Admin", email: "admin@skola.se", password: "admin123", role: "admin" }
  ];

  const selectUser = db.prepare("SELECT id FROM users WHERE email = ?");
  const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, password_salt, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  for (const user of demoUsers) {
    if (selectUser.get(user.email)) {
      continue;
    }

    const password = hashPassword(user.password);
    insertUser.run(user.name, user.email, password.hash, password.salt, user.role, getTimestamp());
  }
}

function createUserAccount(input) {
  const password = hashPassword(input.password);

  db.prepare(`
    INSERT INTO users (name, email, password_hash, password_salt, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(input.name, input.email, password.hash, password.salt, input.role, getTimestamp());

  return getUserByEmail(input.email);
}

function createTicket(user, input) {
  const timestamp = getTimestamp();
  const insertTicket = db.prepare(`
    INSERT INTO tickets (
      code,
      created_by_user_id,
      created_by_name,
      created_by_email,
      category,
      priority,
      subject,
      description,
      status,
      created_at,
      updated_at,
      resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const result = insertTicket.run(
    "",
    user.id,
    user.name,
    user.email,
    input.category,
    "Medel",
    input.subject,
    input.description,
    "Oppen",
    timestamp,
    timestamp,
    null
  );

  const numericId = Number(result.lastInsertRowid);
  const code = `HD-${1000 + numericId}`;
  db.prepare("UPDATE tickets SET code = ? WHERE id = ?").run(code, numericId);
  return getTicketByCode(code);
}

function updateTicket(ticketCode, changes) {
  const now = getTimestamp();
  const resolvedAt = changes.status === "Lost" ? now : null;

  db.prepare(`
    UPDATE tickets
    SET status = ?, priority = ?, updated_at = ?, resolved_at = ?
    WHERE code = ?
  `).run(changes.status, changes.priority, now, resolvedAt, ticketCode);

  return getTicketByCode(ticketCode);
}

function deleteTicket(ticketCode) {
  db.prepare("DELETE FROM tickets WHERE code = ?").run(ticketCode);
}

function replaceTicketsWithDemo() {
  db.exec("DELETE FROM tickets");

  const usersByEmail = getUsersByEmailMap();
  const insertTicket = db.prepare(`
    INSERT INTO tickets (
      code,
      created_by_user_id,
      created_by_name,
      created_by_email,
      category,
      priority,
      subject,
      description,
      status,
      created_at,
      updated_at,
      resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const ticket of [
    {
      code: "HD-1001",
      createdByEmail: "elev@skola.se",
      category: "Inloggning",
      priority: "Hog",
      subject: "Kan inte logga in i elevportalen",
      description: "Jag får felmeddelande när jag försöker logga in efter lösenordsbyte.",
      status: "Oppen",
      createdAt: "2026-04-28 08:15"
    },
    {
      code: "HD-1002",
      createdByEmail: "leo@skola.se",
      category: "Programvara",
      priority: "Medel",
      subject: "Word kraschar vid utskrift",
      description: "När jag försöker skriva ut kursmaterial stängs programmet direkt.",
      status: "Pagar",
      createdAt: "2026-04-28 09:40"
    },
    {
      code: "HD-1003",
      createdByEmail: "elev@skola.se",
      category: "Nätverk",
      priority: "Lag",
      subject: "Svagt wifi i grupprum B",
      description: "Uppkopplingen fungerar men är långsam under lektionstid.",
      status: "Lost",
      createdAt: "2026-04-28 10:05"
    }
  ]) {
    const user = usersByEmail.get(ticket.createdByEmail);
    if (!user) {
      continue;
    }

    const resolvedAt = ticket.status === "Lost" ? ticket.createdAt : null;
    insertTicket.run(
      ticket.code,
      user.id,
      user.name,
      user.email,
      ticket.category,
      ticket.priority,
      ticket.subject,
      ticket.description,
      ticket.status,
      ticket.createdAt,
      ticket.createdAt,
      resolvedAt
    );
  }
}

function getUsersByEmailMap() {
  const rows = db.prepare("SELECT id, name, email FROM users").all();
  const map = new Map();
  for (const row of rows) {
    map.set(row.email, row);
  }
  return map;
}

function getUserByEmail(email) {
  return db.prepare("SELECT * FROM users WHERE email = ?").get(email) || null;
}

function getTicketByCode(code) {
  return db.prepare("SELECT * FROM tickets WHERE code = ?").get(code) || null;
}

function listAdminTickets(filters) {
  const rows = db.prepare("SELECT * FROM tickets ORDER BY id DESC").all();
  const search = filters.search.toLowerCase();

  return rows.filter((ticket) => {
    const matchesSearch =
      !search ||
      [
        ticket.code,
        ticket.created_by_name,
        ticket.created_by_email,
        ticket.category,
        ticket.subject,
        ticket.description
      ].some((value) => String(value).toLowerCase().includes(search));

    const matchesStatus = filters.status === "Alla" || ticket.status === filters.status;
    const matchesPriority = filters.priority === "Alla" || ticket.priority === filters.priority;

    return matchesSearch && matchesStatus && matchesPriority;
  });
}

function getStats() {
  const rows = db.prepare("SELECT status FROM tickets").all();
  return {
    total: rows.length,
    open: rows.filter((ticket) => ticket.status === "Oppen").length,
    progress: rows.filter((ticket) => ticket.status === "Pagar").length,
    resolved: rows.filter((ticket) => ticket.status === "Lost").length
  };
}

function createSession(userId) {
  const sessionId = crypto.randomBytes(24).toString("hex");
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  db.prepare(`
    INSERT INTO sessions (id, user_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(sessionId, userId, now, expiresAt);

  return sessionId;
}

function deleteSession(sessionId) {
  db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
}

function clearExpiredSessions() {
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
}

function getSessionUser(request) {
  const sessionId = getSessionIdFromRequest(request);
  if (!sessionId) {
    return null;
  }

  const row = db.prepare(`
    SELECT users.*
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.id = ? AND sessions.expires_at >= ?
  `).get(sessionId, Date.now());

  return row || null;
}

function getSessionIdFromRequest(request) {
  const cookies = parseCookies(request.headers.cookie || "");
  return cookies[SESSION_COOKIE] || null;
}

function requireRole(user, role, response) {
  if (!user) {
    sendJson(response, 401, { error: "Du måste logga in först." });
    return;
  }

  if (user.role !== role) {
    sendJson(response, 403, { error: "Du saknar behörighet för detta." });
  }
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role
  };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, hash, salt) {
  const calculatedHash = crypto.scryptSync(password, salt, 64);
  const storedHash = Buffer.from(hash, "hex");
  return crypto.timingSafeEqual(calculatedHash, storedHash);
}

function normalizeStatus(value) {
  const normalized = String(value || "").trim();
  const map = {
    "Öppen": "Oppen",
    Oppen: "Oppen",
    "Pågår": "Pagar",
    Pagar: "Pagar",
    "Löst": "Lost",
    Lost: "Lost"
  };

  return map[normalized] || "Oppen";
}

function normalizePriority(value) {
  const normalized = String(value || "").trim();
  const map = {
    "Låg": "Lag",
    Lag: "Lag",
    Medel: "Medel",
    "Hög": "Hog",
    Hog: "Hog",
    Akut: "Akut"
  };

  return map[normalized] || "Medel";
}

function normalizeCategory(value) {
  const normalized = String(value || "").trim();
  const map = {
    Natverk: "Nätverk",
    Nätverk: "Nätverk",
    Hardvara: "Hårdvara",
    Hårdvara: "Hårdvara",
    Ovrigt: "Övrigt",
    Övrigt: "Övrigt"
  };

  return map[normalized] || normalized;
}

function getTimestamp() {
  return new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date()).replace(",", "");
}

async function sendResolvedEmail(ticket) {
  if (!mailer) {
    return {
      sent: false,
      reason: "SMTP är inte konfigurerat ännu."
    };
  }

  try {
    const info = await mailer.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: ticket.created_by_email,
      subject: `Din ticket ${ticket.code} är löst`,
      text: [
        `Hej ${ticket.created_by_name},`,
        "",
        `Din ticket "${ticket.subject}" (${ticket.code}) har markerats som löst i TicketFlow.`,
        "",
        `Kategori: ${ticket.category}`,
        `Prioritet: ${ticket.priority}`,
        "",
        "Vänliga hälsningar,",
        "TicketFlow"
      ].join("\n")
    });

    return {
      sent: true,
      messageId: info.messageId
    };
  } catch (error) {
    console.error("E-post kunde inte skickas", error);
    return {
      sent: false,
      reason: error.message
    };
  }
}

function createMailer() {
  if (!nodemailer) {
    return null;
  }

  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = String(process.env.SMTP_SECURE || "false").toLowerCase() === "true";
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user,
      pass
    }
  });
}

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders
  });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {};
  }

  const rawBody = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(rawBody);
}

function parseCookies(cookieHeader) {
  return cookieHeader.split(";").reduce((cookies, part) => {
    const [name, ...rest] = part.trim().split("=");
    if (!name) {
      return cookies;
    }

    cookies[name] = decodeURIComponent(rest.join("="));
    return cookies;
  }, {});
}

function buildSessionCookie(sessionId) {
  return `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(
    SESSION_TTL_MS / 1000
  )}`;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

function ensureDataDirectory() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return;
  }

  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();

    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}
