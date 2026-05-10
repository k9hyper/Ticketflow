const THEME_KEY = "ticketflow-theme";

const loginPanel = document.querySelector("#login-panel");
const userView = document.querySelector("#user-view");
const adminView = document.querySelector("#admin-view");
const overviewPanel = document.querySelector("#overview-panel");

const loginForm = document.querySelector("#login-form");
const loginMessage = document.querySelector("#login-message");
const logoutButton = document.querySelector("#logout-button");
const themeToggle = document.querySelector("#theme-toggle");

const ticketForm = document.querySelector("#ticket-form");
const ticketMessage = document.querySelector("#ticket-message");
const createUserForm = document.querySelector("#create-user-form");
const createUserMessage = document.querySelector("#create-user-message");
const userProfileName = document.querySelector("#user-profile-name");
const userProfileEmail = document.querySelector("#user-profile-email");
const userResolvedHint = document.querySelector("#user-resolved-hint");

const sessionName = document.querySelector("#session-name");
const sessionRole = document.querySelector("#session-role");

const searchInput = document.querySelector("#search");
const statusFilter = document.querySelector("#status-filter");
const priorityFilter = document.querySelector("#priority-filter");
const clearAllButton = document.querySelector("#clear-all");
const seedDemoButton = document.querySelector("#seed-demo");
const adminTicketList = document.querySelector("#admin-ticket-list");
const adminMessage = document.querySelector("#admin-message");

const metricTotal = document.querySelector("#metric-total");
const metricOpen = document.querySelector("#metric-open");
const metricProgress = document.querySelector("#metric-progress");
const metricResolved = document.querySelector("#metric-resolved");

const state = {
  currentUser: null,
  stats: { total: 0, open: 0, progress: 0, resolved: 0 },
  adminTickets: [],
  theme: loadTheme()
};

applyTheme(state.theme);
attachEventListeners();
initialize();

async function initialize() {
  try {
    const data = await apiRequest("/api/me");
    state.currentUser = data.user;
  } catch (error) {
    state.currentUser = null;
  }

  await refreshApp();
}

function attachEventListeners() {
  loginForm.addEventListener("submit", onLoginSubmit);
  logoutButton.addEventListener("click", onLogoutClick);
  themeToggle.addEventListener("click", onThemeToggle);
  ticketForm.addEventListener("submit", onTicketSubmit);
  createUserForm.addEventListener("submit", onCreateUserSubmit);

  [searchInput, statusFilter, priorityFilter].forEach((element) => {
    element.addEventListener("input", onAdminFilterChange);
    element.addEventListener("change", onAdminFilterChange);
  });

  seedDemoButton.addEventListener("click", onSeedDemo);
  clearAllButton.addEventListener("click", onClearAllTickets);
  adminTicketList.addEventListener("change", onAdminTicketChange);
  adminTicketList.addEventListener("click", onAdminTicketDelete);
}

async function onLoginSubmit(event) {
  event.preventDefault();
  clearMessage(loginMessage);

  const formData = new FormData(loginForm);
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");

  try {
    const data = await apiRequest("/api/login", {
      method: "POST",
      body: { email, password }
    });

    state.currentUser = data.user;
    loginForm.reset();
    await refreshApp();
  } catch (error) {
    setMessage(loginMessage, error.message, "error");
  }
}

async function onLogoutClick() {
  try {
    await apiRequest("/api/logout", { method: "POST" });
  } finally {
    state.currentUser = null;
    clearMessage(loginMessage);
    clearMessage(ticketMessage);
    clearMessage(adminMessage);
    await refreshApp();
  }
}

function onThemeToggle() {
  const nextTheme = state.theme === "dark" ? "light" : "dark";
  applyTheme(nextTheme);
}

async function onTicketSubmit(event) {
  event.preventDefault();
  clearMessage(ticketMessage);

  const formData = new FormData(ticketForm);
  const payload = {
    category: String(formData.get("category") || ""),
    subject: String(formData.get("subject") || ""),
    description: String(formData.get("description") || "")
  };

  try {
    await apiRequest("/api/tickets", {
      method: "POST",
      body: payload
    });

    ticketForm.reset();
    setMessage(
      ticketMessage,
      "Din ticket är sparad. Du får e-post när en admin markerar den som löst.",
      "success"
    );
  } catch (error) {
    setMessage(ticketMessage, error.message, "error");
  }
}

async function onCreateUserSubmit(event) {
  event.preventDefault();
  clearMessage(createUserMessage);

  const formData = new FormData(createUserForm);
  const payload = {
    name: String(formData.get("name") || "").trim(),
    email: String(formData.get("email") || "").trim(),
    password: String(formData.get("password") || ""),
    role: String(formData.get("role") || "user")
  };

  try {
    const data = await apiRequest("/api/admin/users", {
      method: "POST",
      body: payload
    });

    createUserForm.reset();
    setMessage(createUserMessage, `${data.message} Tillfälligt lösenord: ${payload.password}`, "success");
  } catch (error) {
    setMessage(createUserMessage, error.message, "error");
  }
}

async function onAdminFilterChange() {
  if (state.currentUser?.role !== "admin") {
    return;
  }

  await refreshAdminData();
  renderAdminTickets();
}

async function onSeedDemo() {
  clearMessage(adminMessage);

  try {
    const data = await apiRequest("/api/admin/seed-demo", { method: "POST" });
    state.stats = data.stats;
    state.adminTickets = data.tickets;
    setMessage(adminMessage, data.message, "success");
    renderAdminSummary();
    renderAdminTickets();
  } catch (error) {
    setMessage(adminMessage, error.message, "error");
  }
}

async function onClearAllTickets() {
  clearMessage(adminMessage);

  try {
    const data = await apiRequest("/api/admin/tickets", { method: "DELETE" });
    state.stats = data.stats;
    state.adminTickets = [];
    setMessage(adminMessage, data.message, "success");
    renderAdminSummary();
    renderAdminTickets();
  } catch (error) {
    setMessage(adminMessage, error.message, "error");
  }
}

async function onAdminTicketChange(event) {
  const action = event.target.dataset.action;
  if (!action) {
    return;
  }

  const card = event.target.closest(".ticket-card");
  const ticketCode = card?.dataset.ticketCode;
  if (!ticketCode) {
    return;
  }

  const ticket = state.adminTickets.find((item) => item.code === ticketCode);
  if (!ticket) {
    return;
  }

  const payload = {
    status: ticket.status,
    priority: ticket.priority
  };

  if (action === "change-status") {
    payload.status = event.target.value;
  }

  if (action === "change-priority") {
    payload.priority = event.target.value;
  }

  clearMessage(adminMessage);

  try {
    const data = await apiRequest(`/api/admin/tickets/${encodeURIComponent(ticketCode)}`, {
      method: "PATCH",
      body: payload
    });

    replaceAdminTicket(data.ticket);
    state.stats = deriveStatsFromTickets(state.adminTickets);
    renderAdminSummary();
    renderAdminTickets();

    if (data.email?.sent) {
      setMessage(adminMessage, `Ticket ${ticketCode} uppdaterades och e-post skickades.`, "success");
      return;
    }

    if (data.email && !data.email.sent) {
      setMessage(
        adminMessage,
        `Ticket ${ticketCode} markerades som löst, men e-post skickades inte: ${data.email.reason}`,
        "error"
      );
      return;
    }

    setMessage(adminMessage, `Ticket ${ticketCode} uppdaterades.`, "success");
  } catch (error) {
    setMessage(adminMessage, error.message, "error");
  }
}

async function onAdminTicketDelete(event) {
  if (event.target.dataset.action !== "delete-ticket") {
    return;
  }

  const card = event.target.closest(".ticket-card");
  const ticketCode = card?.dataset.ticketCode;
  if (!ticketCode) {
    return;
  }

  clearMessage(adminMessage);

  try {
    await apiRequest(`/api/admin/tickets/${encodeURIComponent(ticketCode)}`, {
      method: "DELETE"
    });

    state.adminTickets = state.adminTickets.filter((ticket) => ticket.code !== ticketCode);
    state.stats = deriveStatsFromTickets(state.adminTickets);
    renderAdminSummary();
    renderAdminTickets();
    setMessage(adminMessage, `Ticket ${ticketCode} togs bort.`, "success");
  } catch (error) {
    setMessage(adminMessage, error.message, "error");
  }
}

async function refreshApp() {
  renderShell();

  if (state.currentUser?.role === "admin") {
    await refreshAdminData();
    renderAdminSummary();
    renderAdminTickets();
    return;
  }

  renderUserPanel();
}

function renderShell() {
  const isLoggedIn = Boolean(state.currentUser);
  const isAdmin = state.currentUser?.role === "admin";
  const isUser = state.currentUser?.role === "user";

  loginPanel.classList.toggle("hidden", isLoggedIn);
  overviewPanel.classList.toggle("hidden", !isAdmin);
  userView.classList.toggle("hidden", !isUser);
  adminView.classList.toggle("hidden", !isAdmin);
  logoutButton.classList.toggle("hidden", !isLoggedIn);

  if (!isLoggedIn) {
    sessionName.textContent = "Inte inloggad";
    sessionRole.textContent = "Logga in som user eller admin för att fortsätta.";
    clearMessage(ticketMessage);
    clearMessage(adminMessage);
  }

  if (isLoggedIn) {
    sessionName.textContent = state.currentUser.name;
    sessionRole.textContent =
      isAdmin
        ? "Admin kan hantera hela ticketkön och skicka löst-notiser via e-post."
        : "User kan skapa tickets och får e-post när en ticket är löst.";
  }
}

function renderUserPanel() {
  if (state.currentUser?.role !== "user") {
    return;
  }

  userProfileName.textContent = state.currentUser.name;
  userProfileEmail.textContent = state.currentUser.email;
  userResolvedHint.textContent = `När en ticket är klar skickas ett mejl till ${state.currentUser.email}.`;
}

async function refreshAdminData() {
  const search = searchInput.value.trim();
  const status = statusFilter.value;
  const priority = priorityFilter.value;

  const [statsData, ticketsData] = await Promise.all([
    apiRequest("/api/admin/stats"),
    apiRequest(
      `/api/admin/tickets?search=${encodeURIComponent(search)}&status=${encodeURIComponent(status)}&priority=${encodeURIComponent(priority)}`
    )
  ]);

  state.stats = statsData.stats;
  state.adminTickets = ticketsData.tickets;
}

function renderAdminSummary() {
  metricTotal.textContent = String(state.stats.total);
  metricOpen.textContent = String(state.stats.open);
  metricProgress.textContent = String(state.stats.progress);
  metricResolved.textContent = String(state.stats.resolved);
}

function renderAdminTickets() {
  adminTicketList.innerHTML = "";

  if (state.adminTickets.length === 0) {
    adminTicketList.append(
      createEmptyState(
        "Inga tickets att visa",
        "Det finns inga tickets som matchar dina filter just nu."
      )
    );
    return;
  }

  for (const ticket of state.adminTickets) {
    adminTicketList.append(createAdminTicketCard(ticket));
  }
}

function createAdminTicketCard(ticket) {
  const card = createElement("article", "ticket-card");
  card.dataset.ticketCode = ticket.code;

  const top = createElement("div", "ticket-card__top");
  const heading = createElement("div");
  heading.append(
    createElement("p", "ticket-card__id", ticket.code),
    createElement("h3", "", ticket.subject)
  );

  const badges = createElement("div", "ticket-card__badges");
  badges.append(
    createBadge(getPriorityLabel(ticket.priority), "priority", ticket.priority),
    createBadge(getStatusLabel(ticket.status), "status", ticket.status)
  );

  top.append(heading, badges);

  const meta = createElement(
    "p",
    "ticket-card__meta",
    `${ticket.created_by_name} • ${ticket.created_by_email} • ${ticket.category} • Skapad ${ticket.created_at}`
  );
  const description = createElement("p", "ticket-card__description", ticket.description);

  const controls = createElement("div", "admin-ticket-controls");

  const statusField = createSelectField("Status", "change-status", [
    { value: "Oppen", label: "Öppen" },
    { value: "Pagar", label: "Pågår" },
    { value: "Lost", label: "Löst" }
  ], ticket.status);

  const priorityField = createSelectField("Prioritet", "change-priority", [
    { value: "Lag", label: "Låg" },
    { value: "Medel", label: "Medel" },
    { value: "Hog", label: "Hög" },
    { value: "Akut", label: "Akut" }
  ], ticket.priority);

  const deleteButton = createElement("button", "button button--danger", "Ta bort ticket");
  deleteButton.type = "button";
  deleteButton.dataset.action = "delete-ticket";

  controls.append(statusField, priorityField, deleteButton);
  card.append(top, meta, description, controls);
  return card;
}

function createSelectField(labelText, action, options, selectedValue) {
  const label = createElement("label", "control-field");
  label.append(createElement("span", "", labelText));

  const select = document.createElement("select");
  select.dataset.action = action;

  for (const optionData of options) {
    const option = document.createElement("option");
    option.value = optionData.value;
    option.textContent = optionData.label;
    option.selected = optionData.value === selectedValue;
    select.append(option);
  }

  label.append(select);
  return label;
}

function replaceAdminTicket(nextTicket) {
  state.adminTickets = state.adminTickets.map((ticket) =>
    ticket.code === nextTicket.code ? nextTicket : ticket
  );
}

function deriveStatsFromTickets(tickets) {
  return {
    total: tickets.length,
    open: tickets.filter((ticket) => ticket.status === "Oppen").length,
    progress: tickets.filter((ticket) => ticket.status === "Pagar").length,
    resolved: tickets.filter((ticket) => ticket.status === "Lost").length
  };
}

function createEmptyState(title, text) {
  const emptyState = createElement("div", "empty-state");
  emptyState.append(createElement("h3", "", title), createElement("p", "", text));
  return emptyState;
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (typeof text === "string") {
    element.textContent = text;
  }
  return element;
}

function createBadge(label, type, value) {
  return createElement("span", `badge badge--${type}-${value}`, label);
}

function getStatusLabel(value) {
  const map = {
    Oppen: "Öppen",
    Pagar: "Pågår",
    Lost: "Löst"
  };

  return map[value] || value;
}

function getPriorityLabel(value) {
  const map = {
    Lag: "Låg",
    Medel: "Medel",
    Hog: "Hög",
    Akut: "Akut"
  };

  return map[value] || value;
}

async function apiRequest(url, options = {}) {
  const config = {
    method: options.method || "GET",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(options.headers || {})
    }
  };

  if (options.body !== undefined) {
    config.body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  }

  const response = await fetch(url, config);
  const rawText = await response.text();
  const payload = rawText ? JSON.parse(rawText) : {};

  if (!response.ok) {
    throw new Error(payload.error || "Något gick fel.");
  }

  return payload;
}

function setMessage(element, text, tone) {
  element.textContent = text;
  element.dataset.tone = tone;
}

function clearMessage(element) {
  element.textContent = "";
  delete element.dataset.tone;
}

function loadTheme() {
  return localStorage.getItem(THEME_KEY) || "light";
}

function applyTheme(theme) {
  state.theme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = state.theme;
  themeToggle.textContent = state.theme === "dark" ? "Light mode" : "Dark mode";
  themeToggle.setAttribute("aria-pressed", String(state.theme === "dark"));
  localStorage.setItem(THEME_KEY, state.theme);
}
