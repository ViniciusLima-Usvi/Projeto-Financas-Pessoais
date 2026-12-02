
    (function () {
      "use strict";
      const DEFAULT_CATEGORIES = ["Alimentação", "Moradia", "Transporte", "Lazer", "Saúde", "Salário", "Outros"];
      let state = { accounts: [], transactions: [], budgets: [], goals: [], categories: DEFAULT_CATEGORIES.slice(), tags: [], balance: 0, invested: 0, invoiceBalance: 0, onboardingDismissed: false, sampleProfile: false };
      let currentUser = null;
      let adminUsers = [];
      let recoveryRequests = [];
      let activeType = "expense";
      let editingAccountName = null;
      let editingTransactionId = null;
      let editingUserId = null;
      let planningType = null;
      let editingBudgetId = null;
      let editingGoalId = null;
      let selectedMonth = "";
      let selectedTransactionMonth = "";
      let toastTimer;
      let confirmationResolver = null;
      let confirmationReturnFocus = null;
      let importPreviewData = null;
      const THEME_STORAGE_KEY = "usvi-theme";
      const sampleFlowData = [
        { label: "Jun", income: 51, expenses: 39 },
        { label: "Jul", income: 65, expenses: 46 },
        { label: "Ago", income: 55, expenses: 44 },
        { label: "Set", income: 77, expenses: 57 },
        { label: "Out", income: 68, expenses: 51 },
        { label: "Nov", income: 88, expenses: 59 }
      ];
      const allocationColors = ["#27765e", "#8bb79c", "#d2a75f", "#cbd9ce", "#6f8fa4"];

      function setTheme(theme, persist) {
        const selectedTheme = theme === "dark" ? "dark" : "light";
        const isDark = selectedTheme === "dark";
        document.documentElement.dataset.theme = selectedTheme;
        const themeToggle = document.getElementById("theme-toggle");
        if (themeToggle) {
          themeToggle.textContent = isDark ? "Usar modo claro" : "Ativar modo escuro";
          themeToggle.setAttribute("aria-pressed", String(isDark));
          themeToggle.setAttribute("aria-label", isDark ? "Desativar modo escuro" : "Ativar modo escuro");
        }
        const themeColor = document.querySelector('meta[name="theme-color"]');
        if (themeColor) themeColor.setAttribute("content", isDark ? "#111815" : "#f5f6f2");
        if (!persist) return true;
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, selectedTheme);
          return true;
        } catch (error) {
          console.error("Não foi possível salvar a preferência de tema neste navegador.", error);
          return false;
        }
      }

      let savedTheme = "light";
      try {
        savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
      } catch (error) {
        console.warn("Não foi possível ler a preferência de tema; o modo claro será usado.", error);
      }
      setTheme(savedTheme, false);

      function getConnectionErrorMessage() {
        if (window.location.protocol === "file:") {
          return "Você abriu o arquivo diretamente. Inicie server.py e acesse http://127.0.0.1:8000.";
        }
        return "Não foi possível conectar ao servidor. Confirme se server.py está em execução e acesse o endereço mostrado no terminal.";
      }

      async function apiRequest(path, options) {
        const requestOptions = options || {};
        const headers = { "X-Requested-With": "XMLHttpRequest" };
        if (requestOptions.body !== undefined) headers["Content-Type"] = "application/json";
        let response;
        try {
          response = await fetch(path, {
            method: requestOptions.method || "GET",
            credentials: "same-origin",
            headers,
            body: requestOptions.body === undefined ? undefined : JSON.stringify(requestOptions.body)
          });
        } catch (error) {
          if (error instanceof TypeError) throw new Error(getConnectionErrorMessage());
          throw error;
        }
        let payload;
        try {
          payload = await response.json();
        } catch (error) {
          throw new Error("Resposta inválida do servidor.");
        }
        if (!response.ok) throw new Error(payload.error || payload.message || "Falha na requisição.");
        return payload;
      }

      async function apiUpload(path, file) {
        let response;
        try {
          response = await fetch(path, {
            method: "POST",
            credentials: "same-origin",
            headers: { "X-Requested-With": "XMLHttpRequest" },
            body: file
          });
        } catch (error) {
          if (error instanceof TypeError) throw new Error(getConnectionErrorMessage());
          throw error;
        }
        let payload;
        try {
          payload = await response.json();
        } catch (error) {
          throw new Error("Resposta inválida do servidor ao ler o arquivo.");
        }
        if (!response.ok) {
          const message = payload.error || payload.message || "Falha ao ler o arquivo.";
          if (path.startsWith("/api/me/import/preview") &&
              (response.status === 404 || message === "JSON inválido.")) {
            throw new Error("O servidor está desatualizado para importar arquivos. Feche o servidor atual, inicie novamente server.py e atualize esta página.");
          }
          throw new Error(message);
        }
        return payload;
      }

      function setAuthMessage(message, isError) {
        const target = document.getElementById("auth-message");
        target.textContent = message || "";
        target.classList.toggle("error", Boolean(isError));
        target.hidden = !message;
      }

      function showAuthMode(mode, message, isError) {
        const forms = {
          login: "login-form",
          setup: "setup-admin-form",
          recovery: "recovery-request-form",
          activate: "activate-form",
          reset: "reset-password-form"
        };
        Object.keys(forms).forEach((key) => {
          document.getElementById(forms[key]).hidden = key !== mode;
        });
        const headings = {
          login: ["Entrar na sua conta", "Acesse seus dados financeiros com seu e-mail e senha."],
          setup: ["Configurar administrador", "Use o token mostrado no terminal do servidor para criar a primeira conta administradora."],
          recovery: ["Recuperar senha", "Um administrador aprova contas pessoais; para contas administradoras, outro administrador deve aprovar."],
          activate: ["Criar senha da conta", "Informe o código de ativação recebido do administrador."],
          reset: ["Redefinir senha", "Informe o código de recuperação entregue pelo administrador que aprovou o pedido."]
        };
        document.getElementById("auth-title").textContent = headings[mode][0];
        document.getElementById("auth-description").textContent = headings[mode][1];
        setAuthMessage(message, isError);
      }

      async function saveState(previousState) {
        if (!previousState) {
          showToast("Não foi possível salvar: estado anterior ausente.");
          return false;
        }
        try {
          await apiRequest("/api/me/finance", { method: "PUT", body: state });
          renderNotifications();
          return true;
        } catch (error) {
          state = previousState;
          renderApplication();
          showToast("Não foi possível salvar: " + error.message);
          return false;
        }
      }

      function cloneFinance() {
        return JSON.parse(JSON.stringify(state));
      }

      function uniqueNames(values) {
        const names = [];
        const seen = new Set();
        values.forEach((value) => {
          const name = String(value || "").trim();
          const key = name.toLocaleLowerCase("pt-BR");
          if (name && !seen.has(key)) {
            seen.add(key);
            names.push(name);
          }
        });
        return names;
      }

      function availableCategories() {
        return uniqueNames(state.categories.concat(
          state.transactions.map((transaction) => transaction.category),
          state.budgets.map((budget) => budget.category)
        ));
      }

      function renderClassificationOptions() {
        const categories = availableCategories();
        [
          ["entry-category", "Outros"],
          ["budget-category", "Alimentação"],
          ["import-default-category", "Outros"]
        ].forEach(([id, fallback]) => {
          const select = document.getElementById(id);
          const selected = select.value;
          select.replaceChildren();
          categories.forEach((category) => {
            const option = document.createElement("option");
            option.value = category;
            option.textContent = category;
            select.appendChild(option);
          });
          select.value = categories.includes(selected) ? selected : categories.includes(fallback) ? fallback : categories[0];
        });
      }

      function renderTagOptions(selectedTags) {
        const container = document.getElementById("entry-tag-options");
        const selected = selectedTags || Array.from(container.querySelectorAll("input:checked"), (input) => input.value);
        container.replaceChildren();
        state.tags.forEach((tag) => {
          const label = document.createElement("label");
          label.className = "tag-option";
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.name = "tags";
          checkbox.value = tag;
          checkbox.checked = selected.includes(tag);
          const text = document.createElement("span");
          text.textContent = tag;
          label.append(checkbox, text);
          container.appendChild(label);
        });
        container.hidden = state.tags.length === 0;
        document.getElementById("entry-tags-field").hidden = state.tags.length === 0;
      }

      function renderClassificationManager() {
        const renderList = (type, items, listId) => {
          const list = document.getElementById(listId);
          list.replaceChildren();
          if (!items.length) {
            const empty = document.createElement("div");
            empty.className = "empty-note";
            empty.textContent = type === "category" ? "Nenhuma categoria cadastrada." : "Nenhuma tag cadastrada.";
            list.appendChild(empty);
            return;
          }
          items.forEach((name) => {
            const inUse = type === "category"
              ? state.transactions.some((transaction) => transaction.category === name) ||
                state.budgets.some((budget) => budget.category === name)
              : state.transactions.some((transaction) => (transaction.tags || []).includes(name));
            const row = document.createElement("div");
            row.className = "classification-row";
            const label = document.createElement("div");
            const title = document.createElement("strong");
            title.textContent = name;
            label.appendChild(title);
            if (inUse) {
              const note = document.createElement("small");
              note.textContent = "Em uso";
              label.appendChild(note);
            }
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "secondary-button";
            remove.textContent = "Remover";
            remove.disabled = inUse || type === "category" && items.length === 1;
            remove.dataset.classificationDelete = type;
            remove.dataset.classificationName = name;
            remove.setAttribute("aria-label", "Remover " + name);
            if (type === "category" && items.length === 1) remove.title = "Mantenha pelo menos uma categoria.";
            row.append(label, remove);
            list.appendChild(row);
          });
        };
        renderList("category", state.categories, "category-list");
        renderList("tag", state.tags, "tag-list");
      }

      function openClassificationModal() {
        renderClassificationOptions();
        renderTagOptions();
        renderClassificationManager();
        document.getElementById("classification-modal-backdrop").classList.add("open");
        document.getElementById("new-category").focus();
      }

      function closeClassificationModal() {
        document.getElementById("classification-modal-backdrop").classList.remove("open");
      }

      async function addClassification(type, value) {
        const name = value.trim();
        const maxLength = type === "category" ? 60 : 40;
        const items = type === "category" ? state.categories : state.tags;
        if (!name || name.length > maxLength) {
          showToast("Informe um nome válido com até " + maxLength + " caracteres.");
          return false;
        }
        if (items.some((item) => item.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"))) {
          showToast("Já existe uma " + (type === "category" ? "categoria" : "tag") + " com esse nome.");
          return false;
        }
        if (items.length >= 100) {
          showToast("O limite de " + (type === "category" ? "categorias" : "tags") + " foi atingido.");
          return false;
        }
        const previous = cloneFinance();
        items.push(name);
        if (!await saveState(previous)) return false;
        renderClassificationOptions();
        renderTagOptions();
        renderClassificationManager();
        showToast((type === "category" ? "Categoria" : "Tag") + " adicionada.");
        return true;
      }

      async function removeClassification(type, name) {
        if (type === "category" && state.categories.length === 1) {
          showToast("Mantenha pelo menos uma categoria.");
          return;
        }
        const inUse = type === "category"
          ? state.transactions.some((transaction) => transaction.category === name) ||
            state.budgets.some((budget) => budget.category === name)
          : state.transactions.some((transaction) => (transaction.tags || []).includes(name));
        if (inUse) {
          showToast("Não é possível remover este item enquanto estiver em uso.");
          return;
        }
        const previous = cloneFinance();
        if (type === "category") state.categories = state.categories.filter((item) => item !== name);
        else state.tags = state.tags.filter((item) => item !== name);
        if (!await saveState(previous)) return;
        renderClassificationOptions();
        renderTagOptions();
        renderClassificationManager();
        showToast((type === "category" ? "Categoria" : "Tag") + " removida.");
      }

      async function refreshAdminData() {
        if (!currentUser || currentUser.role !== "admin") return;
        const usersResponse = await apiRequest("/api/admin/users");
        const requestsResponse = await apiRequest("/api/admin/recovery-requests");
        adminUsers = usersResponse.users;
        recoveryRequests = requestsResponse.requests;
        renderUsers();
        renderRecoveryRequests();
        renderNotifications();
      }

      async function enterApp(session) {
        currentUser = session.user;
        state = Object.assign({
          accounts: [],
          transactions: [],
          budgets: [],
          goals: [],
          categories: DEFAULT_CATEGORIES.slice(),
          tags: [],
          balance: 0,
          invested: 0,
          invoiceBalance: 0,
          onboardingDismissed: false,
          sampleProfile: false
        }, session.finance);
        document.body.classList.remove("auth-required");
        document.getElementById("auth-screen").hidden = true;
        try {
          await refreshAdminData();
        } catch (error) {
          console.error("Falha ao carregar dados administrativos:", error);
          showToast("Não foi possível carregar a administração: " + error.message);
        }
        renderApplication();
      }

      async function initializeApp() {
        try {
          const bootstrap = await apiRequest("/api/bootstrap");
          if (bootstrap.setupRequired) {
            showAuthMode("setup");
            return;
          }
          try {
            await enterApp(await apiRequest("/api/me"));
          } catch (error) {
            if (error.message.includes("login") || error.message.includes("sessão")) {
              showAuthMode("login");
            } else {
              throw error;
            }
          }
        } catch (error) {
          showAuthMode("login", error.message, true);
        }
      }

      async function submitAuthForm(event, mode) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const value = (id) => document.getElementById(id).value;
        try {
          if (mode === "setup") {
            const session = await apiRequest("/api/setup/admin", {
              method: "POST",
              body: {
                setupToken: value("setup-token"),
                name: value("setup-name").trim(),
                email: value("setup-email").trim(),
                password: value("setup-password")
              }
            });
            form.reset();
            await enterApp(session);
            return;
          }
          if (mode === "login") {
            const session = await apiRequest("/api/auth/login", {
              method: "POST",
              body: { email: value("login-email").trim(), password: value("login-password") }
            });
            form.reset();
            await enterApp(session);
            return;
          }
          if (mode === "recovery") {
            const result = await apiRequest("/api/auth/recovery/request", {
              method: "POST",
              body: { email: value("recovery-email").trim() }
            });
            showAuthMode("recovery", result.message);
            return;
          }
          if (mode === "activate" || mode === "reset") {
            const passwordId = mode === "activate" ? "activate-password" : "reset-password";
            const confirmId = mode === "activate" ? "activate-password-confirm" : "reset-password-confirm";
            if (value(passwordId) !== value(confirmId)) {
              showAuthMode(mode, "As senhas não conferem.", true);
              return;
            }
            const result = await apiRequest(mode === "activate" ? "/api/auth/activate" : "/api/auth/recovery/reset", {
              method: "POST",
              body: {
                email: value(mode === "activate" ? "activate-email" : "reset-email").trim(),
                code: value(mode === "activate" ? "activate-code" : "reset-code"),
                password: value(passwordId)
              }
            });
            form.reset();
            showAuthMode("login", result.message);
          }
        } catch (error) {
          showAuthMode(mode, error.message, true);
        }
      }

      function money(value) {
        return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
      }

      function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, function (char) {
          return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
        });
      }

      function displayDate(value) {
        const parts = value.split("-");
        return parts.length === 3 ? parts[2] + "/" + parts[1] : value;
      }

      function getTransactionAccountName(transaction) {
        const account = String(transaction.account || "");
        const contributionSuffix = " → Carteira de investimentos";
        return transaction.type === "contribution" && account.endsWith(contributionSuffix)
          ? account.slice(0, -contributionSuffix.length)
          : account;
      }

      function adjustTransactionEffects(transaction, direction) {
        const amount = transaction.amount * direction;
        state.balance += amount;
        const accountName = getTransactionAccountName(transaction);
        const source = state.accounts.find((item) => item.name === accountName);
        if (source) source.balance += amount;
        if (transaction.type === "contribution") state.invested += direction * Math.abs(transaction.amount);
      }

      function renderTransactions(targetId, limit, monthKey) {
        const target = document.getElementById(targetId);
        const transactions = state.transactions
          .filter((item) => !monthKey || String(item.date).slice(0, 7) === monthKey)
          .sort((a, b) => b.date.localeCompare(a.date));
        const rows = typeof limit === "number" ? transactions.slice(0, limit) : transactions;
        if (!rows.length) {
          target.innerHTML = monthKey
            ? '<div class="empty-note">Não há movimentações em ' + escapeHtml(monthLabel(monthKey)) + '.</div>'
            : '<div class="empty-note">Nenhuma movimentação por aqui. Use “Novo lançamento” para começar.</div>';
          return;
        }
        if (targetId === "all-transactions") {
          const groups = new Map();
          rows.forEach((item) => {
            const key = String(item.date).slice(0, 7);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(item);
          });
          target.innerHTML = Array.from(groups.entries()).map(([month, items]) =>
            '<section class="transaction-month-group"><h3 class="transaction-month-heading">' + escapeHtml(monthLabel(month)) +
            '</h3>' + renderTransactionTable(items) + '</section>'
          ).join("");
          return;
        }
        target.innerHTML = renderTransactionTable(rows);
      }

      function renderTransactionTable(rows) {
        return '<table class="transactions-table"><thead><tr><th>Movimentação</th><th>Categoria</th><th>Data</th><th>Conta / destino</th><th style="text-align:right">Valor</th><th>Ações</th></tr></thead><tbody>' +
          rows.map((item) => {
            const icon = item.type === "income" ? "↙" : item.type === "contribution" ? "◈" : "↗";
            const signClass = item.amount > 0 ? "positive" : item.type === "contribution" ? "" : "negative";
            const transactionId = escapeHtml(String(item.id));
            const description = escapeHtml(item.description);
            const details = [
              item.type === "contribution" ? "Aporte · não é despesa de consumo" : item.type === "income" ? "Entrada" : "Saída",
              item.counterparty ? "Quem: " + escapeHtml(item.counterparty) : "",
              item.paymentMethod ? "Pagamento: " + escapeHtml(item.paymentMethod) : "",
              item.tags && item.tags.length ? "Tags: " + item.tags.map(escapeHtml).join(", ") : ""
            ].filter(Boolean).join(" · ");
            return "<tr><td><div class=\"transaction-name\"><span class=\"transaction-icon\">" + icon + "</span><span>" + description + "<small class=\"transaction-sub\">" + details + "</small></span></div></td><td><span class=\"category-pill\">" + escapeHtml(item.category) + "</span></td><td>" + displayDate(escapeHtml(item.date)) + "</td><td>" + escapeHtml(item.account || "Carteira") + "</td><td class=\"amount " + signClass + "\">" + (item.amount > 0 ? "+ " : "− ") + money(Math.abs(item.amount)) + "</td><td class=\"transaction-actions-cell\"><div class=\"transaction-actions\"><button type=\"button\" class=\"secondary-button\" data-transaction-action=\"edit\" data-transaction-id=\"" + transactionId + "\" aria-label=\"Editar movimentação " + description + "\">Editar</button><button type=\"button\" class=\"secondary-button\" data-transaction-action=\"delete\" data-transaction-id=\"" + transactionId + "\" aria-label=\"Excluir movimentação " + description + "\">Excluir</button></div></td></tr>";
          }).join("") + "</tbody></table>";
      }

      function currentMonthKey() {
        const now = new Date();
        return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
      }

      function localDateValue(date) {
        const value = date || new Date();
        return value.getFullYear() + "-" + String(value.getMonth() + 1).padStart(2, "0") + "-" +
          String(value.getDate()).padStart(2, "0");
      }

      function monthLabel(monthKey) {
        const parts = monthKey.split("-");
        const date = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
        const label = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(date);
        return label.charAt(0).toUpperCase() + label.slice(1);
      }

      function availableMonthKeys() {
        const months = new Set();
        const now = new Date();
        for (let offset = 0; offset < 12; offset += 1) {
          const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
          months.add(date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0"));
        }
        state.transactions.forEach((item) => {
          if (/^\d{4}-\d{2}-\d{2}$/.test(String(item.date))) months.add(String(item.date).slice(0, 7));
        });
        return Array.from(months).sort((a, b) => b.localeCompare(a));
      }

      function renderMonthOptions() {
        const select = document.getElementById("dashboard-period-select");
        const orderedMonths = availableMonthKeys();
        if (!orderedMonths.includes(selectedMonth)) selectedMonth = currentMonthKey();
        select.innerHTML = orderedMonths.map((month) =>
          '<option value="' + escapeHtml(month) + '">' + escapeHtml(monthLabel(month)) + '</option>'
        ).join("");
        select.value = selectedMonth;
      }

      function renderTransactionMonthOptions() {
        const select = document.getElementById("transaction-month-filter");
        const months = availableMonthKeys();
        if (selectedTransactionMonth && !months.includes(selectedTransactionMonth)) selectedTransactionMonth = "";
        select.innerHTML = '<option value="">Todos os meses</option>' + months.map((month) =>
          '<option value="' + escapeHtml(month) + '">' + escapeHtml(monthLabel(month)) + '</option>'
        ).join("");
        select.value = selectedTransactionMonth;
      }

      function statementTransactions() {
        return state.transactions.filter((item) =>
          !selectedTransactionMonth || String(item.date).slice(0, 7) === selectedTransactionMonth);
      }

      function renderStatement() {
        const transactions = statementTransactions();
        document.getElementById("transactions-heading").textContent = selectedTransactionMonth
          ? "Movimentações de " + monthLabel(selectedTransactionMonth)
          : "Movimentações";
        document.getElementById("transactions-caption").textContent = selectedTransactionMonth
          ? transactions.length + (transactions.length === 1 ? " movimentação no mês" : " movimentações no mês")
          : transactions.length + (transactions.length === 1
            ? " movimentação, organizada por mês"
            : " movimentações, organizadas por mês");
        renderTransactions("all-transactions", undefined, selectedTransactionMonth);
      }
      function renderMonthlySummary() {
        const monthTransactions = state.transactions.filter((item) => String(item.date).slice(0, 7) === selectedMonth);
        const income = monthTransactions.reduce((total, item) =>
          total + (item.type === "income" ? Math.abs(Number(item.amount) || 0) : 0), 0);
        const expenses = monthTransactions.reduce((total, item) =>
          total + (item.type === "expense" ? Math.abs(Number(item.amount) || 0) : 0), 0);
        const contributions = monthTransactions.reduce((total, item) =>
          total + (item.type === "contribution" ? Math.abs(Number(item.amount) || 0) : 0), 0);
        const cashChange = income - expenses - contributions;
        const formattedMonth = monthLabel(selectedMonth);
        const cashChangeValue = document.getElementById("monthly-cash-change-value");

        document.getElementById("monthly-summary-title").textContent = "Resumo de " + formattedMonth;
        document.getElementById("monthly-income-value").textContent = money(income);
        document.getElementById("monthly-expense-value").textContent = money(expenses);
        document.getElementById("monthly-contribution-value").textContent = money(contributions);
        cashChangeValue.textContent = (cashChange > 0 ? "+ " : cashChange < 0 ? "− " : "") + money(Math.abs(cashChange));
        cashChangeValue.classList.toggle("positive", cashChange > 0);
        cashChangeValue.classList.toggle("negative", cashChange < 0);
        document.getElementById("monthly-transactions-title").textContent = "Movimentações de " + formattedMonth;
        document.getElementById("monthly-transactions-caption").textContent =
          monthTransactions.length + (monthTransactions.length === 1 ? " movimentação no período" : " movimentações no período");
        renderMonthlyFlowChart();
        renderTransactions("recent-transactions", undefined, selectedMonth);
      }

      function renderMonthlyFlowChart() {
        const chart = document.getElementById("monthly-flow-chart");
        const emptyNote = document.getElementById("empty-flow-chart-note");
        let months;

        if (state.sampleProfile) {
          months = sampleFlowData;
        } else {
          const parts = selectedMonth.split("-").map(Number);
          months = [];
          for (let offset = 5; offset >= 0; offset -= 1) {
            const date = new Date(parts[0], parts[1] - 1 - offset, 1);
            const monthKey = date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
            const transactions = state.transactions.filter((item) => String(item.date).slice(0, 7) === monthKey);
            const shortMonth = new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(date).replace(".", "");
            months.push({
              label: shortMonth.charAt(0).toLocaleUpperCase("pt-BR") + shortMonth.slice(1),
              income: transactions.reduce((total, item) =>
                total + (item.type === "income" ? Math.abs(Number(item.amount) || 0) : 0), 0),
              expenses: transactions.reduce((total, item) =>
                total + (item.type === "expense" ? Math.abs(Number(item.amount) || 0) : 0), 0)
            });
          }
        }

        const maximum = state.sampleProfile
          ? 100
          : Math.max(0, ...months.map((month) => Math.max(month.income, month.expenses)));
        const hasFlow = months.some((month) => month.income > 0 || month.expenses > 0);
        chart.replaceChildren();
        chart.hidden = !hasFlow;
        emptyNote.hidden = hasFlow;
        emptyNote.textContent = "Não há receitas ou despesas nos seis meses selecionados.";
        chart.setAttribute("aria-label", state.sampleProfile
          ? "Gráfico de fluxo mensal demonstrativo"
          : "Gráfico de fluxo mensal dos seis meses até " + monthLabel(selectedMonth));

        if (!hasFlow) return;
        months.forEach((month, index) => {
          const group = document.createElement("div");
          group.className = "bar-group" + (index === months.length - 1 ? " current" : "");
          const incomeLabel = state.sampleProfile ? month.income + "%" : money(month.income);
          const expenseLabel = state.sampleProfile ? month.expenses + "%" : money(month.expenses);
          group.setAttribute("aria-label", month.label + ": entradas " + incomeLabel + ", saídas " + expenseLabel);

          [["in", month.income, "Entradas"], ["out", month.expenses, "Saídas"]].forEach(([type, value, label]) => {
            const bar = document.createElement("i");
            bar.className = "bar " + type;
            bar.style.height = maximum ? (value / maximum * 100) + "%" : "0";
            bar.title = label + ": " + (state.sampleProfile ? value + "%" : money(value));
            if (!value) bar.hidden = true;
            group.appendChild(bar);
          });

          const monthLabelElement = document.createElement("span");
          monthLabelElement.className = "bar-label";
          monthLabelElement.textContent = month.label;
          group.appendChild(monthLabelElement);
          chart.appendChild(group);
        });
      }

      function compactMoney(amount) {
        if (amount < 1000) return money(amount);
        return "R$ " + (amount / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "k";
      }

      function renderAllocationChart() {
        const chart = document.getElementById("allocation-donut");
        const list = document.getElementById("allocation-list");
        const chartBody = chart.closest(".allocation-body");
        const emptyNote = document.getElementById("empty-allocation-chart-note");
        const sampleAllocations = [
          { category: "Ações", amount: 43 },
          { category: "Renda fixa", amount: 26 },
          { category: "FIIs", amount: 17 },
          { category: "Outros", amount: 14 }
        ];
        const allocationTotals = new Map();

        if (!state.sampleProfile) {
          state.transactions.forEach((item) => {
            if (item.type !== "contribution") return;
            const amount = Math.abs(Number(item.amount) || 0);
            if (!amount) return;
            const category = String(item.category || "").trim() || "Outros investimentos";
            allocationTotals.set(category, (allocationTotals.get(category) || 0) + amount);
          });
        }

        const allocations = state.sampleProfile
          ? sampleAllocations
          : Array.from(allocationTotals, ([category, amount]) => ({ category, amount }))
            .sort((left, right) => right.amount - left.amount);
        const total = allocations.reduce((sum, item) => sum + item.amount, 0);
        chartBody.hidden = total <= 0;
        emptyNote.hidden = total > 0;
        emptyNote.textContent = "Ainda não há aportes detalhados para mostrar neste perfil.";
        if (total <= 0) return;

        let stop = 0;
        const segments = allocations.map((item, index) => {
          const percentage = item.amount / total * 100;
          const nextStop = stop + percentage;
          const color = allocationColors[index % allocationColors.length];
          const segment = { category: item.category, percentage, color, start: stop, end: nextStop };
          stop = nextStop;
          return segment;
        });
        chart.style.background = "conic-gradient(" + segments.map((segment) =>
          segment.color + " " + segment.start + "% " + segment.end + "%"
        ).join(", ") + ")";
        chart.setAttribute("aria-label", "Alocação: " + segments.map((segment) =>
          segment.category + " " + Math.round(segment.percentage) + "%"
        ).join(", "));
        chart.querySelector(".donut-label strong").textContent = state.sampleProfile ? "R$ 38,4k" : compactMoney(state.invested);
        list.replaceChildren();
        segments.forEach((segment) => {
          const row = document.createElement("div");
          row.className = "allocation-row";
          const name = document.createElement("span");
          name.className = "allocation-name";
          const dot = document.createElement("i");
          dot.className = "asset-dot";
          dot.style.background = segment.color;
          name.appendChild(dot);
          name.appendChild(document.createTextNode(segment.category));
          const percentage = document.createElement("strong");
          percentage.textContent = Math.round(segment.percentage) + "%";
          row.append(name, percentage);
          list.appendChild(row);
        });
      }

      function renderStats() {
        document.getElementById("balance-value").textContent = money(state.balance);
        document.getElementById("invested-value").textContent = money(state.invested);
        document.getElementById("investment-return-foot").innerHTML = state.sampleProfile
          ? '<span class="positive">+ 8,4%</span> de rentabilidade no ano'
          : "Rentabilidade ainda não calculada: não há histórico de cotações.";
        document.getElementById("invoice-value").textContent = money(state.invoiceBalance);
        document.getElementById("networth-value").textContent = money(state.balance + state.invested - state.invoiceBalance);
        document.getElementById("portfolio-total").textContent = money(state.invested);
        document.getElementById("portfolio-asset-count").textContent = state.sampleProfile
          ? "Em 12 ativos"
          : state.invested > 0 ? "Aportes registrados; ativos individuais não informados." : "Nenhum aporte registrado.";
        document.getElementById("invoice-stat").hidden = !state.sampleProfile && state.invoiceBalance <= 0;
        document.getElementById("monthly-flow-summary").textContent = "Posição atual consolidada";
        const hasContributionData = state.transactions.some((item) =>
          item.type === "contribution" && Math.abs(Number(item.amount) || 0) > 0);
        const hasInvestmentData = state.sampleProfile || state.invested > 0 || hasContributionData;
        document.getElementById("sample-allocation-panel").hidden = !hasInvestmentData;
        document.getElementById("empty-allocation-panel").hidden = hasInvestmentData;
        document.getElementById("empty-allocation-note").textContent = hasInvestmentData
          ? "Este perfil tem aportes registrados; a lista de ativos ainda não foi configurada."
          : "Ainda não há investimentos neste perfil.";
        renderAllocationChart();
        document.getElementById("invoice-panel").hidden = !state.sampleProfile && state.invoiceBalance <= 0;
        document.getElementById("empty-invoice-panel").hidden = state.sampleProfile || state.invoiceBalance > 0;
        document.getElementById("sample-return-stat").hidden = !state.sampleProfile;
        document.getElementById("sample-dividend-stat").hidden = !state.sampleProfile;
        document.getElementById("sample-assets-panel").hidden = !state.sampleProfile;
        document.getElementById("empty-assets-panel").hidden = state.sampleProfile;
        document.getElementById("sample-performance-stats").hidden = !state.sampleProfile;
        document.getElementById("sample-performance-panel").hidden = !state.sampleProfile;
        document.getElementById("empty-performance-panel").hidden = state.sampleProfile;
      }

      function getNotifications() {
        const notifications = [];
        const month = currentMonthKey();
        const today = localDateValue();
        state.budgets.forEach((budget) => {
          const monthlyLimit = Number(budget.monthlyLimit);
          const spent = budgetSpentForMonth(budget.category, month);
          if (monthlyLimit > 0 && spent > monthlyLimit) {
            notifications.push({
              severity: "warning",
              title: "Orçamento ultrapassado",
              detail: budget.category + ": o limite foi excedido em " + money(spent - monthlyLimit) + " neste mês.",
              view: "budget",
              action: "Ver orçamento"
            });
          }
        });
        state.goals.forEach((goal) => {
          const deadline = String(goal.deadline || "");
          if (/^\d{4}-\d{2}-\d{2}$/.test(deadline) &&
              deadline < today && Number(goal.savedAmount) < Number(goal.targetAmount)) {
            notifications.push({
              severity: "warning",
              title: "Meta com prazo vencido",
              detail: 'A meta "' + goal.name + '" ainda não atingiu o valor desejado.',
              view: "budget",
              action: "Ver metas"
            });
          }
        });
        if (currentUser && currentUser.role === "admin") {
          recoveryRequests.filter((item) => item.status === "pending").forEach((item) => {
            notifications.push({
              severity: "error",
              title: "Recuperação de senha pendente",
              detail: item.role === "admin" && item.user_id === currentUser.id
                ? "A solicitação de " + item.name + " precisa ser aprovada por outro administrador."
                : "A solicitação de " + item.name + " aguarda aprovação de um administrador.",
              view: "settings",
              action: "Ver solicitações"
            });
          });
        }
        return notifications;
      }

      function renderNotifications() {
        const notifications = getNotifications();
        const badge = document.getElementById("notification-count");
        const button = document.getElementById("notifications-button");
        if (!badge || !button) return;
        badge.textContent = notifications.length > 99 ? "99+" : String(notifications.length);
        badge.hidden = notifications.length === 0;
        button.setAttribute("aria-label", notifications.length
          ? "Notificações, " + notifications.length + (notifications.length === 1 ? " aviso" : " avisos")
          : "Notificações");
        document.getElementById("notifications-list").innerHTML = notifications.map((item) =>
          '<article class="notification-item ' + item.severity + '"><strong>' + escapeHtml(item.title) +
          '</strong><p>' + escapeHtml(item.detail) + '</p><button type="button" class="secondary-button" data-dialog-view="' +
          escapeHtml(item.view) + '">' + escapeHtml(item.action) + '</button></article>'
        ).join("") || '<div class="notification-empty">Você está em dia. Não há avisos por enquanto.</div>';
      }

      function renderDateGreeting() {
        const now = new Date();
        const hour = now.getHours();
        const greeting = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
        const dateLabel = new Intl.DateTimeFormat("pt-BR", {
          weekday: "long",
          day: "numeric",
          month: "long"
        }).format(now);
        document.getElementById("dashboard-greeting").textContent = greeting;
        document.getElementById("dashboard-current-date").textContent =
          dateLabel.charAt(0).toLocaleUpperCase("pt-BR") + dateLabel.slice(1);
      }

      function renderProfile() {
        const name = currentUser ? currentUser.name : "Minha conta";
        const roleName = currentUser && currentUser.role === "admin" ? "Administrador" : "Conta pessoal";
        document.getElementById("active-user-name").textContent = name;
        document.getElementById("active-user-avatar").textContent = Array.from(name.trim())[0] || "U";
        document.getElementById("active-user-role").textContent = roleName;
        document.getElementById("active-user-role").classList.toggle("admin", Boolean(currentUser && currentUser.role === "admin"));
        document.getElementById("active-greeting-name").textContent = name;
        renderDateGreeting();
        document.getElementById("profile-modal-name").textContent = name;
        document.getElementById("profile-modal-email").textContent = currentUser ? currentUser.email : "";
        document.getElementById("profile-modal-role").textContent = roleName;
        document.getElementById("profile-manage-users").hidden = !currentUser || currentUser.role !== "admin";
      }

      function renderUsers() {
        const section = document.getElementById("admin-users-section");
        const recoverySection = document.getElementById("admin-recovery-section");
        const personalSection = document.getElementById("personal-security-section");
        const isAdmin = currentUser && currentUser.role === "admin";
        section.hidden = !isAdmin;
        recoverySection.hidden = !isAdmin;
        personalSection.hidden = isAdmin;
        const target = document.getElementById("user-list");
        const rows = adminUsers.map((user) => {
          const roleName = user.role === "admin" ? "Administrador" : "Conta pessoal";
          const roleClass = user.role === "admin" ? "admin" : "personal";
          const deletedAdmin = user.role === "admin" && !user.active;
          const status = deletedAdmin
            ? "Excluída (recuperável)"
            : user.mustSetPassword ? "Aguardando criação da senha" : user.active ? "Ativa" : "Desativada";
          const editAction = deletedAdmin ? "" :
            '<button type="button" class="secondary-button" data-user-action="edit" data-user-id="' + escapeHtml(user.id) +
            '" aria-label="Editar usuário ' + escapeHtml(user.name) + '">Editar</button>';
          const actions = user.id === currentUser.id
            ? ""
            : deletedAdmin
              ? '<button type="button" class="secondary-button" data-user-action="restore" data-user-id="' +
                escapeHtml(user.id) + '" aria-label="Restaurar administrador ' + escapeHtml(user.name) + '">Restaurar</button>'
              : '<button type="button" class="secondary-button" data-user-action="delete" data-user-id="' +
                escapeHtml(user.id) + '" aria-label="Excluir usuário ' + escapeHtml(user.name) + '">Excluir</button>';
          return '<tr><td><div class="user-name-line"><strong>' + escapeHtml(user.name) +
            '</strong><span class="user-role-tag ' + roleClass + '">' + roleName + '</span></div><span class="transaction-sub">' + escapeHtml(user.email) +
            '</span></td><td>' + escapeHtml(status) + '</td><td><div class="user-actions">' +
            editAction + actions + '</div></td></tr>';
        }).join("");
        target.innerHTML = rows
          ? '<div class="table-wrap"><table class="user-management-table"><thead><tr><th>Usuário</th><th>Status</th><th>Ações</th></tr></thead><tbody>' +
            rows + '</tbody></table></div>'
          : '<div class="empty-note">Nenhum usuário cadastrado.</div>';
      }

      function budgetSpentForMonth(category, month) {
        return state.transactions.reduce((total, transaction) =>
          total + (transaction.type === "expense" &&
            transaction.category === category &&
            String(transaction.date).slice(0, 7) === month
            ? Math.abs(Number(transaction.amount) || 0)
            : 0), 0);
      }

      function renderBudgetAndGoals() {
        const month = currentMonthKey();
        document.getElementById("budget-month-title").textContent = "Orçamentos de " + monthLabel(month);
        const budgetList = document.getElementById("budget-list");
        const budgetCards = state.budgets.map((budget) => {
          const monthlyLimit = Number(budget.monthlyLimit);
          const spent = budgetSpentForMonth(budget.category, month);
          const percent = monthlyLimit > 0 ? Math.round(spent / monthlyLimit * 100) : 0;
          const exceeded = spent > monthlyLimit;
          const progress = Math.min(100, percent);
          const detail = exceeded
            ? "Limite excedido em " + money(spent - monthlyLimit)
            : spent === monthlyLimit ? "Limite atingido" : "Restam " + money(monthlyLimit - spent);
          const id = escapeHtml(String(budget.id));
          return '<article class="mini-card budget-card"><div class="budget-card-header"><strong>' + escapeHtml(budget.category) +
            '</strong></div><strong class="budget-card-amount">' + money(spent) + ' <small>de ' + money(monthlyLimit) +
            '</small></strong><span class="budget-card-detail">' + percent + '% do limite · ' + detail +
            '</span><div class="progress budget-progress' + (exceeded ? ' over-budget' : '') +
            '"><i style="width:' + progress + '%"></i></div><div class="budget-actions">' +
            '<button type="button" class="secondary-button" data-planning-action="edit-budget" data-planning-id="' + id +
            '" aria-label="Editar orçamento de ' + escapeHtml(budget.category) + '">Editar</button>' +
            '<button type="button" class="secondary-button" data-planning-action="delete-budget" data-planning-id="' + id +
            '" aria-label="Excluir orçamento de ' + escapeHtml(budget.category) + '">Excluir</button></div></article>';
        }).join("");
        budgetList.innerHTML = budgetCards || '<div class="empty-note">Nenhum orçamento mensal cadastrado.</div>';

        const goalList = document.getElementById("goal-list");
        const goalCards = state.goals.map((goal) => {
          const targetAmount = Number(goal.targetAmount);
          const savedAmount = Number(goal.savedAmount);
          const percent = targetAmount > 0 ? Math.round(savedAmount / targetAmount * 100) : 0;
          const progress = Math.min(100, percent);
          const complete = savedAmount >= targetAmount;
          const deadline = goal.deadline.split("-");
          const formattedDeadline = deadline[2] + "/" + deadline[1] + "/" + deadline[0];
          const id = escapeHtml(String(goal.id));
          return '<article class="goal-card"><div class="goal-card-header"><div><strong>' + escapeHtml(goal.name) +
            '</strong><small>Prazo: ' + escapeHtml(formattedDeadline) + '</small></div>' +
            (complete ? '<span class="user-role-tag admin">Concluída</span>' : '') + '</div>' +
            '<div class="goal-progress-label"><span>' + money(savedAmount) + ' de ' + money(targetAmount) +
            '</span><strong>' + percent + '%</strong></div><div class="progress"><i style="width:' + progress +
            '%"></i></div><span class="budget-card-detail">' +
            (complete ? "Objetivo alcançado!" : "Faltam " + money(targetAmount - savedAmount)) +
            '</span><div class="budget-actions"><button type="button" class="secondary-button" data-planning-action="edit-goal" data-planning-id="' +
            id + '" aria-label="Editar meta ' + escapeHtml(goal.name) + '">Editar</button>' +
            '<button type="button" class="secondary-button" data-planning-action="delete-goal" data-planning-id="' + id +
            '" aria-label="Excluir meta ' + escapeHtml(goal.name) + '">Excluir</button></div></article>';
        }).join("");
        goalList.innerHTML = goalCards || '<div class="empty-note">Nenhuma meta de economia cadastrada.</div>';
      }

      function renderRecoveryRequests() {
        const target = document.getElementById("recovery-list");
        target.innerHTML = recoveryRequests.map((item) => {
          const isAdminRequest = item.role === "admin";
          const selfAdminRequest = isAdminRequest && currentUser && item.user_id === currentUser.id;
          const status = item.status === "approved"
            ? "Aprovada; código já emitido"
            : selfAdminRequest ? "Aguardando aprovação de outro administrador" : "Aguardando aprovação";
          const roleName = isAdminRequest ? "Administrador" : "Conta pessoal";
          const action = item.status === "pending" && !selfAdminRequest
            ? '<button type="button" class="secondary-button" data-recovery-approve="' + item.id + '">Aprovar e gerar código</button>'
            : "";
          return '<div class="setting-row"><div><strong>' + escapeHtml(item.name) + ' <span class="user-role-tag ' +
            (isAdminRequest ? "admin" : "personal") + '">' + roleName + '</span></strong><span>' +
            escapeHtml(item.email) + ' · ' + status + '</span></div><div class="user-actions">' + action + '</div></div>';
        }).join("") || '<div class="empty-note">Não há solicitações de recuperação pendentes.</div>';
      }

      function renderApplication() {
        renderProfile();
        renderMonthOptions();
        renderTransactionMonthOptions();
        renderClassificationOptions();
        renderTagOptions();
        renderClassificationManager();
        renderStats();
        renderNotifications();
        renderAccounts();
        renderUsers();
        renderBudgetAndGoals();
        renderMonthlySummary();
        renderStatement();
        document.getElementById("onboarding").hidden = state.onboardingDismissed;
      }

      function renderAccounts() {
        const target = document.getElementById("account-list");
        const accountCards = state.accounts.map((account) =>
          '<article class="mini-card account-card"><span>Conta · ' + escapeHtml(account.name) +
          '</span><strong>' + money(account.balance) + '</strong><small>Dados isolados desta conta</small>' +
          '<div class="account-card-actions"><button type="button" class="secondary-button" data-account-action="edit" data-account-name="' + escapeHtml(account.name) +
          '" aria-label="Editar conta ' + escapeHtml(account.name) + '">Editar</button><button type="button" class="secondary-button" data-account-action="delete" data-account-name="' + escapeHtml(account.name) +
          '" aria-label="Excluir conta ' + escapeHtml(account.name) + '">Excluir</button></div></article>'
        ).join("");
        target.innerHTML = accountCards;
        if (!state.accounts.length) {
          target.innerHTML = '<div class="empty-note">Este perfil ainda não tem contas. Use “Adicionar conta” para começar.</div>';
        }
        const accountSelect = document.getElementById("entry-account");
        const selected = accountSelect.value;
        accountSelect.innerHTML = state.accounts.map((account) =>
          '<option value="' + escapeHtml(account.name) + '">' + escapeHtml(account.name) + '</option>'
        ).join("");
        if (state.accounts.some((account) => account.name === selected)) accountSelect.value = selected;
        accountSelect.required = state.accounts.length > 0;
      }

      function showView(name) {
        document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === "view-" + name));
        document.querySelectorAll("[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === name));
        const labels = {
          overview: ["Visão geral", "Resumo"],
          transactions: ["Dia a dia", "Extrato"],
          accounts: ["Dia a dia", "Contas e cartões"],
          budget: ["Dia a dia", "Orçamento e metas"],
          portfolio: ["Patrimônio", "Carteira de ativos"],
          performance: ["Patrimônio", "Proventos e rentabilidade"],
          settings: ["Preferências", "Configurações"]
        };
        document.getElementById("crumb-group").textContent = labels[name][0];
        document.getElementById("crumb-current").textContent = labels[name][1];
        window.scrollTo({ top: 0, behavior: "smooth" });
      }

      function showToast(message) {
        const toast = document.getElementById("toast");
        toast.textContent = message;
        toast.classList.add("show");
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2800);
      }

      function confirmAction(title, message, actionLabel) {
        if (confirmationResolver) throw new Error("Já existe uma confirmação aberta.");
        const backdrop = document.getElementById("confirmation-backdrop");
        document.getElementById("confirmation-title").textContent = title;
        document.getElementById("confirmation-message").textContent = message;
        document.getElementById("accept-confirmation").textContent = actionLabel || "Excluir";
        confirmationReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        backdrop.classList.add("open");
        document.getElementById("cancel-confirmation").focus();
        return new Promise((resolve) => {
          confirmationResolver = resolve;
        });
      }

      function finishConfirmation(confirmed) {
        if (!confirmationResolver) return;
        const resolve = confirmationResolver;
        const returnFocus = confirmationReturnFocus;
        confirmationResolver = null;
        confirmationReturnFocus = null;
        document.getElementById("confirmation-backdrop").classList.remove("open");
        resolve(confirmed);
        if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
      }

      function initializePasswordVisibility() {
        document.querySelectorAll('input[type="password"]').forEach((input) => {
          const wrapper = document.createElement("div");
          wrapper.className = "password-input";
          input.parentNode.insertBefore(wrapper, input);
          wrapper.appendChild(input);

          const toggle = document.createElement("button");
          toggle.type = "button";
          toggle.className = "password-toggle";
          toggle.textContent = "Mostrar";
          toggle.setAttribute("aria-label", "Mostrar senha");
          toggle.setAttribute("aria-controls", input.id);
          toggle.setAttribute("aria-pressed", "false");
          toggle.addEventListener("click", () => {
            const showPassword = input.type === "password";
            input.type = showPassword ? "text" : "password";
            toggle.textContent = showPassword ? "Ocultar" : "Mostrar";
            toggle.setAttribute("aria-label", showPassword ? "Ocultar senha" : "Mostrar senha");
            toggle.setAttribute("aria-pressed", String(showPassword));
            input.focus();
          });
          wrapper.appendChild(toggle);

          if (input.form) {
            input.form.addEventListener("reset", () => {
              window.setTimeout(() => {
                input.type = "password";
                toggle.textContent = "Mostrar";
                toggle.setAttribute("aria-label", "Mostrar senha");
                toggle.setAttribute("aria-pressed", "false");
              }, 0);
            });
          }
        });
      }

      function openModal(type, accountName, transactionId) {
        if (type !== "account" && !state.accounts.length) {
          showToast("Adicione uma conta a este perfil antes de lançar movimentações.");
          type = "account";
          accountName = null;
        }
        document.getElementById("modal-backdrop").classList.add("open");
        document.getElementById("entry-date").value = localDateValue();
        editingAccountName = type === "account" && accountName ? accountName : null;
        editingTransactionId = transactionId ? String(transactionId) : null;
        setType(type || "expense");
        if (editingAccountName) {
          const account = state.accounts.find((item) => item.name === editingAccountName);
          if (!account) {
            closeModal();
            showToast("Não foi possível localizar essa conta.");
            return;
          }
          document.getElementById("entry-description").value = account.name;
          document.getElementById("entry-amount").value = account.balance;
        }
        document.getElementById("entry-description").focus();
      }

      function closeModal() {
        document.getElementById("modal-backdrop").classList.remove("open");
        document.getElementById("entry-form").reset();
        editingAccountName = null;
        editingTransactionId = null;
        setType("expense");
      }

      function setType(type) {
        activeType = type;
        document.querySelectorAll(".type-switch button").forEach((button) => button.classList.toggle("selected", button.dataset.type === type));
        document.querySelector(".type-switch").hidden = type === "account";
        const contribution = type === "contribution";
        const income = type === "income";
        const account = type === "account";
        document.getElementById("asset-field").hidden = !contribution;
        document.getElementById("category-field").hidden = contribution || account;
        document.getElementById("entry-tags-field").hidden = account || state.tags.length === 0;
        document.getElementById("account-field").hidden = account;
        document.getElementById("date-field").hidden = account;
        document.getElementById("entry-date").required = !account;
        document.getElementById("entry-amount").min = account ? "0" : "0.01";
        document.querySelector('label[for="entry-description"]').textContent = account ? "Nome da conta" : "Descrição";
        document.getElementById("entry-description").placeholder = account ? "Ex.: Conta poupança" : "Ex.: Supermercado";
        document.querySelector('label[for="entry-amount"]').textContent = account ? "Saldo atual (R$)" : "Valor (R$)";
        document.getElementById("modal-title").textContent = account
          ? editingAccountName ? "Editar conta" : "Adicionar conta"
          : editingTransactionId ? "Editar movimentação" : contribution ? "Registrar aporte" : income ? "Registrar receita" : "Novo lançamento";
        document.getElementById("modal-subtitle").textContent = account
          ? editingAccountName ? "Atualize o nome ou o saldo desta conta." : "Informe o nome e o saldo atual da conta."
          : editingTransactionId
            ? "Atualize os dados da movimentação e salve as alterações."
          : contribution
            ? "Transfira dinheiro para sua carteira sem classificá-lo como gasto de consumo."
            : "Registre uma movimentação sem sair da tela.";
        document.getElementById("submit-entry").textContent = account
          ? editingAccountName ? "Salvar alterações" : "Criar conta"
          : editingTransactionId ? "Salvar alterações" : contribution ? "Confirmar aporte" : "Salvar lançamento";
      }

      async function deleteAccount(name) {
        const account = state.accounts.find((item) => item.name === name);
        if (!account) {
          showToast("Não foi possível localizar essa conta.");
          return;
        }
        const relatedTransactions = state.transactions.filter((item) => getTransactionAccountName(item) === name);
        const confirmMessage = relatedTransactions.length
          ? 'Excluir a conta "' + name + '" e suas ' + relatedTransactions.length + ' movimentações? O saldo, os lançamentos e os aportes vinculados serão removidos.'
          : 'Excluir a conta "' + name + '"? O saldo será removido do total.';
        if (!await confirmAction("Excluir conta", confirmMessage, "Excluir conta")) return;
        const previous = cloneFinance();
        state.accounts = state.accounts.filter((item) => item.name !== name);
        state.transactions = state.transactions.filter((item) => getTransactionAccountName(item) !== name);
        state.balance -= account.balance;
        state.invested -= relatedTransactions.reduce((total, item) =>
          total + (item.type === "contribution" ? Math.abs(item.amount) : 0), 0);
        if (!await saveState(previous)) return;
        renderApplication();
        showToast("Conta e movimentações vinculadas excluídas.");
      }

      function openTransactionModal(transactionId) {
        const transaction = state.transactions.find((item) => String(item.id) === String(transactionId));
        if (!transaction) {
          showToast("Não foi possível localizar essa movimentação.");
          return;
        }
        const sourceAccount = getTransactionAccountName(transaction);
        if (!state.accounts.some((item) => item.name === sourceAccount)) {
          showToast("A conta vinculada não existe mais. Exclua esta movimentação ou confira suas contas.");
          return;
        }
        openModal(transaction.type, null, transaction.id);
        document.getElementById("entry-description").value = transaction.description;
        document.getElementById("entry-amount").value = Math.abs(transaction.amount);
        document.getElementById("entry-date").value = transaction.date;
        document.getElementById("entry-account").value = sourceAccount;
        if (transaction.type === "contribution") {
          document.getElementById("entry-asset").value = transaction.category;
        } else {
          document.getElementById("entry-category").value = transaction.category;
        }
        renderTagOptions(transaction.tags || []);
        document.getElementById("entry-description").focus();
      }

      async function deleteTransaction(transactionId) {
        const index = state.transactions.findIndex((item) => String(item.id) === String(transactionId));
        if (index < 0) {
          showToast("Não foi possível localizar essa movimentação.");
          return;
        }
        const transaction = state.transactions[index];
        if (!await confirmAction("Excluir movimentação", 'Excluir "' + transaction.description + '"? O saldo da conta e os totais serão atualizados.')) return;
        const previous = cloneFinance();
        adjustTransactionEffects(transaction, -1);
        state.transactions.splice(index, 1);
        if (!await saveState(previous)) return;
        renderApplication();
        showToast("Movimentação excluída e totais atualizados.");
      }

      function openUserModal(userId) {
        editingUserId = userId || null;
        const user = editingUserId ? adminUsers.find((item) => item.id === editingUserId) : null;
        if (editingUserId && !user) {
          showToast("Não foi possível localizar esse usuário.");
          return;
        }
        document.getElementById("user-modal-title").textContent = user ? "Editar usuário" : "Adicionar usuário";
        document.getElementById("user-modal-subtitle").textContent = user
          ? "Atualize os dados e o papel. Os dados financeiros permanecem isolados."
          : "O novo usuário receberá um código para criar a própria senha.";
        document.getElementById("save-user").textContent = user ? "Salvar alterações" : "Criar conta";
        document.getElementById("user-name").value = user ? user.name : "";
        document.getElementById("user-email").value = user ? user.email : "";
        document.getElementById("user-role").value = user ? user.role : "personal";
        document.getElementById("user-role").disabled = Boolean(user && user.id === currentUser.id);
        document.getElementById("user-modal-backdrop").classList.add("open");
        document.getElementById("user-name").focus();
      }

      function closeUserModal() {
        document.getElementById("user-modal-backdrop").classList.remove("open");
        document.getElementById("user-form").reset();
        editingUserId = null;
      }

      function openPlanningModal(type, recordId) {
        const isBudget = type === "budget";
        const budget = isBudget && recordId
          ? state.budgets.find((item) => String(item.id) === String(recordId))
          : null;
        const goal = !isBudget && recordId
          ? state.goals.find((item) => String(item.id) === String(recordId))
          : null;
        if (recordId && !budget && !goal) {
          showToast("Não foi possível localizar este registro.");
          return;
        }

        planningType = type;
        editingBudgetId = budget ? String(budget.id) : null;
        editingGoalId = goal ? String(goal.id) : null;
        document.getElementById("planning-modal-title").textContent = isBudget
          ? budget ? "Editar orçamento" : "Novo orçamento"
          : goal ? "Editar meta" : "Nova meta";
        document.getElementById("planning-modal-subtitle").textContent = isBudget
          ? "Defina o limite mensal para esta categoria."
          : "Informe o valor guardado, o objetivo e o prazo.";
        document.getElementById("save-planning").textContent = isBudget ? "Salvar orçamento" : "Salvar meta";
        document.getElementById("budget-category-field").hidden = !isBudget;
        document.getElementById("budget-limit-field").hidden = !isBudget;
        document.getElementById("goal-name-field").hidden = isBudget;
        document.getElementById("goal-target-field").hidden = isBudget;
        document.getElementById("goal-saved-field").hidden = isBudget;
        document.getElementById("goal-deadline-field").hidden = isBudget;
        document.getElementById("budget-limit").required = isBudget;
        document.getElementById("goal-name").required = !isBudget;
        document.getElementById("goal-target").required = !isBudget;
        document.getElementById("goal-saved").required = !isBudget;
        document.getElementById("goal-deadline").required = !isBudget;
        document.getElementById("budget-category").value = budget ? budget.category : "Alimentação";
        document.getElementById("budget-limit").value = budget ? budget.monthlyLimit : "";
        document.getElementById("goal-name").value = goal ? goal.name : "";
        document.getElementById("goal-target").value = goal ? goal.targetAmount : "";
        document.getElementById("goal-saved").value = goal ? goal.savedAmount : "0";
        const nextYear = new Date();
        nextYear.setFullYear(nextYear.getFullYear() + 1);
        document.getElementById("goal-deadline").value = goal ? goal.deadline : localDateValue(nextYear);
        document.getElementById("planning-modal-backdrop").classList.add("open");
        document.getElementById(isBudget ? "budget-category" : "goal-name").focus();
      }

      function closePlanningModal() {
        document.getElementById("planning-modal-backdrop").classList.remove("open");
        document.getElementById("planning-form").reset();
        planningType = null;
        editingBudgetId = null;
        editingGoalId = null;
      }

      async function savePlanning(event) {
        event.preventDefault();
        const savedType = planningType;
        const previous = cloneFinance();
        if (planningType === "budget") {
          const category = document.getElementById("budget-category").value;
          const monthlyLimit = Number(document.getElementById("budget-limit").value);
          const duplicate = state.budgets.some((item) =>
            item.category.toLocaleLowerCase() === category.toLocaleLowerCase() &&
            String(item.id) !== String(editingBudgetId));
          if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) {
            showToast("Informe um limite mensal maior que zero.");
            return;
          }
          if (duplicate) {
            showToast("Já existe um orçamento para esta categoria.");
            return;
          }
          const index = editingBudgetId
            ? state.budgets.findIndex((item) => String(item.id) === editingBudgetId)
            : -1;
          if (editingBudgetId && index < 0) {
            showToast("Não foi possível localizar este orçamento.");
            return;
          }
          const budget = {
            id: editingBudgetId || "budget-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
            category,
            monthlyLimit
          };
          if (index >= 0) state.budgets[index] = budget;
          else state.budgets.push(budget);
        } else if (planningType === "goal") {
          const name = document.getElementById("goal-name").value.trim();
          const targetAmount = Number(document.getElementById("goal-target").value);
          const savedAmount = Number(document.getElementById("goal-saved").value);
          const deadline = document.getElementById("goal-deadline").value;
          if (!name || name.length > 60 || !Number.isFinite(targetAmount) || targetAmount <= 0 ||
              !Number.isFinite(savedAmount) || savedAmount < 0 || !deadline) {
            showToast("Preencha os dados da meta com valores válidos.");
            return;
          }
          const index = editingGoalId
            ? state.goals.findIndex((item) => String(item.id) === editingGoalId)
            : -1;
          if (editingGoalId && index < 0) {
            showToast("Não foi possível localizar esta meta.");
            return;
          }
          const goal = {
            id: editingGoalId || "goal-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
            name,
            targetAmount,
            savedAmount,
            deadline
          };
          if (index >= 0) state.goals[index] = goal;
          else state.goals.push(goal);
        } else {
          showToast("Tipo de planejamento inválido.");
          return;
        }
        if (!await saveState(previous)) return;
        closePlanningModal();
        renderBudgetAndGoals();
        showToast(savedType === "budget" ? "Orçamento salvo." : "Meta salva.");
      }

      async function deleteBudget(budgetId) {
        const budget = state.budgets.find((item) => String(item.id) === String(budgetId));
        if (!budget) {
          showToast("Não foi possível localizar este orçamento.");
          return;
        }
        if (!await confirmAction("Excluir orçamento", 'Excluir o orçamento de "' + budget.category + '"?')) return;
        const previous = cloneFinance();
        state.budgets = state.budgets.filter((item) => String(item.id) !== String(budgetId));
        if (!await saveState(previous)) return;
        renderBudgetAndGoals();
        showToast("Orçamento excluído.");
      }

      async function deleteGoal(goalId) {
        const goal = state.goals.find((item) => String(item.id) === String(goalId));
        if (!goal) {
          showToast("Não foi possível localizar esta meta.");
          return;
        }
        if (!await confirmAction("Excluir meta", 'Excluir a meta "' + goal.name + '"?')) return;
        const previous = cloneFinance();
        state.goals = state.goals.filter((item) => String(item.id) !== String(goalId));
        if (!await saveState(previous)) return;
        renderBudgetAndGoals();
        showToast("Meta excluída.");
      }

      function openProfileModal() {
        if (!currentUser) return;
        renderProfile();
        document.getElementById("profile-modal-backdrop").classList.add("open");
      }

      function closeProfileModal() {
        document.getElementById("profile-modal-backdrop").classList.remove("open");
      }

      function openHelpModal() {
        document.getElementById("help-modal-backdrop").classList.add("open");
        document.getElementById("close-help-modal").focus();
      }

      function closeHelpModal() {
        document.getElementById("help-modal-backdrop").classList.remove("open");
      }

      async function openNotificationsModal() {
        if (currentUser && currentUser.role === "admin") {
          try {
            await refreshAdminData();
          } catch (error) {
            showToast("Não foi possível atualizar as notificações: " + error.message);
          }
        }
        renderNotifications();
        document.getElementById("notifications-modal-backdrop").classList.add("open");
        document.getElementById("close-notifications-modal").focus();
      }

      function closeNotificationsModal() {
        document.getElementById("notifications-modal-backdrop").classList.remove("open");
      }

      async function deleteUser(userId) {
        const user = adminUsers.find((item) => item.id === userId);
        if (!user) {
          showToast("Não foi possível localizar esse usuário.");
          return;
        }
        if (user.id === currentUser.id) {
          showToast("Não é possível excluir a própria conta. Peça a outro administrador.");
          return;
        }
        const isAdmin = user.role === "admin";
        const message = isAdmin
          ? 'Excluir "' + user.name + '"? A conta ficará inativa, os dados financeiros serão preservados e outro administrador poderá restaurá-la.'
          : 'Excluir "' + user.name + '" e todos os dados financeiros vinculados a essa conta?';
        if (!await confirmAction(isAdmin ? "Excluir administrador" : "Excluir usuário", message)) return;
        try {
          await apiRequest("/api/admin/users/" + encodeURIComponent(userId), { method: "DELETE" });
          await refreshAdminData();
          showToast(isAdmin
            ? "Conta administradora excluída. Os dados foram preservados para restauração."
            : "Usuário e seus dados foram excluídos.");
        } catch (error) {
          showToast("Não foi possível excluir: " + error.message);
        }
      }

      async function restoreUser(userId) {
        const user = adminUsers.find((item) => item.id === userId && item.role === "admin" && !item.active);
        if (!user) {
          showToast("Não foi possível localizar a conta administradora excluída.");
          return;
        }
        if (!await confirmAction("Restaurar administrador", 'Restaurar "' + user.name + '" e reativar o acesso?', "Restaurar")) return;
        try {
          await apiRequest("/api/admin/users/" + encodeURIComponent(userId) + "/restore", {
            method: "POST",
            body: {}
          });
          await refreshAdminData();
          showToast("Conta administradora restaurada. Os dados financeiros foram mantidos.");
        } catch (error) {
          showToast("Não foi possível restaurar: " + error.message);
        }
      }

      function showAdminCode(message, code) {
        document.getElementById("admin-code-message").textContent = message;
        document.getElementById("admin-code").textContent = code;
        document.getElementById("admin-code-result").hidden = false;
        document.getElementById("admin-code-result").scrollIntoView({ behavior: "smooth", block: "nearest" });
      }

      async function approveRecovery(requestId) {
        try {
          const result = await apiRequest("/api/admin/recovery-requests/" + encodeURIComponent(requestId) + "/approve", { method: "POST", body: {} });
          showAdminCode(result.message, result.recoveryCode);
          await refreshAdminData();
        } catch (error) {
          showToast("Não foi possível aprovar a recuperação: " + error.message);
        }
      }

      function normalizeImportHeader(value) {
        return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
          .toLowerCase().replace(/[^a-z0-9]+/g, "");
      }

      function findImportColumn(headers, aliases) {
        const normalizedHeaders = headers.map(normalizeImportHeader);
        const normalizedAliases = aliases.map(normalizeImportHeader);
        for (const alias of normalizedAliases) {
          const exact = normalizedHeaders.indexOf(alias);
          if (exact >= 0) return exact;
        }
        for (const alias of normalizedAliases.sort((a, b) => b.length - a.length)) {
          if (alias.length < 5) continue;
          const match = normalizedHeaders.findIndex((header) => header.includes(alias));
          if (match >= 0) return match;
        }
        return null;
      }

      function configureImportColumn(selectId, columns, selectedIndex) {
        const select = document.getElementById(selectId);
        select.options.length = 0;
        const emptyOption = document.createElement("option");
        emptyOption.value = "";
        emptyOption.textContent = "— Não selecionar —";
        select.appendChild(emptyOption);
        columns.forEach((column, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = (index + 1) + ". " + (column || "(sem título)");
          select.appendChild(option);
        });
        select.value = selectedIndex === null ? "" : String(selectedIndex);
      }

      function getImportColumnMapping(headers) {
        return {
          date: findImportColumn(headers, ["data", "date", "data do lancamento", "data da transacao", "data movimento", "transaction date"]),
          description: findImportColumn(headers, ["descricao", "description", "historico", "detalhe", "memo", "observacao", "motivo", "item"]),
          income: findImportColumn(headers, ["receitas", "receita", "credito", "creditos", "entrada", "valor recebido", "valor credito", "income"]),
          expense: findImportColumn(headers, ["despesas", "despesa", "debito", "debitos", "saida", "valor gasto", "valor debito", "expense"]),
          counterparty: findImportColumn(headers, ["quem", "favorecido", "beneficiario", "destinatario", "pagador", "estabelecimento", "fornecedor", "cliente", "payee"]),
          payment: findImportColumn(headers, ["pagamento", "forma de pagamento", "meio de pagamento", "metodo de pagamento", "payment method"]),
          category: findImportColumn(headers, ["categoria", "category", "classificacao", "classe"])
        };
      }

      function getSelectedImportSheets() {
        if (!importPreviewData) return [];
        const selected = document.getElementById("import-sheet").value;
        if (selected === "all") return importPreviewData.sheets.filter((sheet) => sheet.compatible);
        const index = Number(selected);
        return Number.isInteger(index) && importPreviewData.sheets[index]
          ? [importPreviewData.sheets[index]]
          : [];
      }

      function configureImportMapping(columns) {
        const mapping = getImportColumnMapping(columns);
        configureImportColumn("import-date-column", columns, mapping.date);
        configureImportColumn("import-description-column", columns, mapping.description);
        configureImportColumn("import-income-column", columns, mapping.income);
        configureImportColumn("import-expense-column", columns, mapping.expense);
        configureImportColumn("import-counterparty-column", columns, mapping.counterparty);
        configureImportColumn("import-payment-column", columns, mapping.payment);
        configureImportColumn("import-category-column", columns, mapping.category);
      }

      function updateImportSheetSelection() {
        const selectedSheets = getSelectedImportSheets();
        const sheet = selectedSheets[0] || (importPreviewData && importPreviewData.sheets[0]);
        configureImportMapping(sheet ? sheet.columns : []);
        renderImportPreview();
      }

      function openImportPreview(file, preview) {
        const sheets = Array.isArray(preview.sheets) && preview.sheets.length
          ? preview.sheets
          : [{ name: "Dados", columns: preview.columns, rows: preview.rows, compatible: true }];
        importPreviewData = {
          fileName: file.name,
          sheets
        };
        const sheetField = document.getElementById("import-sheet-field");
        const sheetSelect = document.getElementById("import-sheet");
        const compatibleSheets = sheets.filter((sheet) => sheet.compatible);
        sheetSelect.options.length = 0;
        if (sheets.length > 1 && compatibleSheets.length) {
          const allOption = document.createElement("option");
          allOption.value = "all";
          allOption.textContent = "Todas as abas compatíveis (" + compatibleSheets.length + ")";
          sheetSelect.appendChild(allOption);
        }
        sheets.forEach((sheet, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = sheet.name + (sheet.compatible ? "" : " · cabeçalhos diferentes");
          sheetSelect.appendChild(option);
        });
        sheetField.hidden = sheets.length < 2;
        const defaultSheetIndex = sheets.findIndex((sheet) => sheet.compatible);
        sheetSelect.value = sheets.length > 1 && compatibleSheets.length > 1
          ? "all"
          : String(defaultSheetIndex >= 0 ? defaultSheetIndex : 0);
        document.getElementById("import-file-name").textContent = file.name +
          (sheets.length > 1 ? " · " + sheets.length + " abas detectadas" : "");
        const accountSelect = document.getElementById("import-account");
        accountSelect.options.length = 0;
        state.accounts.forEach((account) => {
          const option = document.createElement("option");
          option.value = account.name;
          option.textContent = account.name;
          accountSelect.appendChild(option);
        });
        if (!state.accounts.length) {
          const option = document.createElement("option");
          option.value = "";
          option.textContent = "Cadastre uma conta antes de importar";
          accountSelect.appendChild(option);
        }
        const selectedSheets = getSelectedImportSheets();
        configureImportMapping((selectedSheets[0] || sheets[0]).columns);
        document.getElementById("import-default-category").value = "Outros";
        document.getElementById("import-preview-backdrop").classList.add("open");
        renderImportPreview();
        document.getElementById("import-account").focus();
      }

      function closeImportPreview() {
        document.getElementById("import-preview-backdrop").classList.remove("open");
        importPreviewData = null;
        document.getElementById("file-input").value = "";
      }

      async function loadImportFile(file) {
        const extension = file.name.split(".").pop().toLowerCase();
        if (extension !== "xlsx" && extension !== "csv") {
          throw new Error("Selecione uma planilha .xlsx ou um arquivo .csv.");
        }
        if (!file.size) throw new Error("O arquivo está vazio.");
        if (file.size > 5 * 1024 * 1024) throw new Error("O arquivo deve ter no máximo 5 MB.");
        showToast("Lendo " + file.name + "...");
        const preview = await apiUpload("/api/me/import/preview?filename=" + encodeURIComponent(file.name), file);
        if (!Array.isArray(preview.columns) || !Array.isArray(preview.rows)) {
          throw new Error("O servidor retornou uma tabela inválida.");
        }
        openImportPreview(file, preview);
      }

      function importColumnValue(row, selectId) {
        const selected = document.getElementById(selectId).value;
        if (selected === "") return "";
        const index = Number(selected);
        return row[index] === undefined || row[index] === null ? "" : row[index];
      }

      function parseImportDate(value) {
        if (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 100000) {
          return new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000).toISOString().slice(0, 10);
        }
        const text = String(value || "").trim();
        let parts = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
        let year;
        let month;
        let day;
        if (parts) {
          year = Number(parts[1]);
          month = Number(parts[2]);
          day = Number(parts[3]);
        } else {
          parts = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/);
          if (!parts) return "";
          day = Number(parts[1]);
          month = Number(parts[2]);
          year = Number(parts[3]);
        }
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
        return year + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
      }

      function parseImportAmount(value) {
        if (typeof value === "number") return Number.isFinite(value) ? Math.abs(value) : NaN;
        let text = String(value === null || value === undefined ? "" : value).trim();
        if (!text || /^[−–—-]+$/.test(text)) return 0;
        const isParenthetical = /^\(.*\)$/.test(text);
        text = text.replace(/[^\d,.-]/g, "");
        if (!/\d/.test(text)) return NaN;
        const lastComma = text.lastIndexOf(",");
        const lastDot = text.lastIndexOf(".");
        if (lastComma >= 0 && lastDot >= 0) {
          if (lastComma > lastDot) text = text.replace(/\./g, "").replace(",", ".");
          else text = text.replace(/,/g, "");
        } else if (lastComma >= 0) {
          text = text.replace(/\./g, "").replace(",", ".");
        } else if ((text.match(/\./g) || []).length > 1) {
          const decimalPosition = text.lastIndexOf(".");
          text = text.slice(0, decimalPosition).replace(/\./g, "") + text.slice(decimalPosition);
        } else if (lastDot >= 0 && text.length - lastDot - 1 === 3) {
          text = text.replace(".", "");
        }
        const amount = Number(text);
        return Number.isFinite(amount) ? Math.abs(isParenthetical ? -amount : amount) : NaN;
      }

      function buildImportedTransactions() {
        const requiredColumns = ["import-date-column", "import-description-column", "import-income-column", "import-expense-column"];
        const selectedSheets = getSelectedImportSheets();
        const rows = selectedSheets.flatMap((sheet) => sheet.rows);
        if (!importPreviewData || requiredColumns.some((id) => document.getElementById(id).value === "")) {
          return { transactions: [], skippedRows: rows.length, missingColumns: true };
        }
        const accountName = document.getElementById("import-account").value;
        const transactions = [];
        let skippedRows = 0;
        rows.forEach((row) => {
          const date = parseImportDate(importColumnValue(row, "import-date-column"));
          const description = String(importColumnValue(row, "import-description-column") || "").trim();
          const income = parseImportAmount(importColumnValue(row, "import-income-column"));
          const expense = parseImportAmount(importColumnValue(row, "import-expense-column"));
          const counterparty = String(importColumnValue(row, "import-counterparty-column") || "").trim();
          const paymentMethod = String(importColumnValue(row, "import-payment-column") || "").trim();
          const mappedCategory = String(importColumnValue(row, "import-category-column") || "").trim();
          const category = mappedCategory || document.getElementById("import-default-category").value;
          if (!date || !description || !Number.isFinite(income) || !Number.isFinite(expense) ||
              description.length > 120 || category.length > 80 || counterparty.length > 120 || paymentMethod.length > 80) {
            skippedRows += 1;
            return;
          }
          if (income <= 0 && expense <= 0) {
            skippedRows += 1;
            return;
          }
          const add = (type, amount) => {
            if (amount <= 0) return;
            transactions.push({
              id: "import-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9),
              description,
              category,
              account: accountName,
              date,
              amount: type === "income" ? amount : -amount,
              type,
              counterparty,
              paymentMethod
            });
          };
          add("income", income);
          add("expense", expense);
        });
        return { transactions, skippedRows, missingColumns: false };
      }

      function renderImportPreview() {
        const result = buildImportedTransactions();
        const accountName = document.getElementById("import-account").value;
        const summary = document.getElementById("import-summary");
        const confirmButton = document.getElementById("confirm-import");
        const previewTable = document.getElementById("import-preview-table");
        let message = "";
        if (result.missingColumns) {
          message = "Selecione as colunas obrigatórias: Data, Descrição, Receitas e Despesas.";
        } else if (!accountName) {
          message = "Cadastre uma conta antes de importar movimentações.";
        } else if (!result.transactions.length) {
          message = "Nenhuma movimentação válida foi encontrada. Confira o mapeamento e os valores.";
        } else {
          message = result.transactions.length + (result.transactions.length === 1 ? " movimentação pronta para importar." : " movimentações prontas para importar.");
          if (result.skippedRows) message += " " + result.skippedRows + (result.skippedRows === 1 ? " linha será ignorada por estar vazia ou inválida." : " linhas serão ignoradas por estarem vazias ou inválidas.");
        }
        summary.textContent = message;
        summary.classList.toggle("error", result.missingColumns || !accountName || !result.transactions.length);
        confirmButton.disabled = result.missingColumns || !accountName || !result.transactions.length;
        if (!result.transactions.length) {
          previewTable.innerHTML = '<div class="import-preview-empty">A prévia das movimentações aparecerá aqui.</div>';
          return;
        }
        previewTable.innerHTML = '<table class="import-preview-table"><thead><tr><th>Data</th><th>Descrição</th><th>Tipo</th><th>Valor</th><th>Quem</th><th>Pagamento</th></tr></thead><tbody>' +
          result.transactions.slice(0, 8).map((transaction) =>
            '<tr><td>' + displayDate(transaction.date) + '</td><td>' + escapeHtml(transaction.description) +
            '</td><td>' + (transaction.type === "income" ? "Receita" : "Despesa") + '</td><td class="amount ' +
            (transaction.type === "income" ? "positive" : "negative") + '">' + money(Math.abs(transaction.amount)) +
            '</td><td>' + escapeHtml(transaction.counterparty || "—") + '</td><td>' +
            escapeHtml(transaction.paymentMethod || "—") + '</td></tr>'
          ).join("") + '</tbody></table>' +
          (result.transactions.length > 8 ? '<div class="import-preview-empty">Mostrando 8 de ' + result.transactions.length + ' movimentações.</div>' : "");
      }

      async function confirmImport() {
        const result = buildImportedTransactions();
        if (!result.transactions.length) {
          renderImportPreview();
          return;
        }
        if (!state.accounts.some((account) => account.name === document.getElementById("import-account").value)) {
          showToast("Selecione uma conta válida para vincular as movimentações.");
          renderImportPreview();
          return;
        }
        if (state.transactions.length + result.transactions.length > 5000) {
          showToast("A importação excederia o limite de 5.000 movimentações desta conta.");
          return;
        }
        const previous = cloneFinance();
        result.transactions.forEach((transaction) => {
          state.transactions.push(transaction);
          adjustTransactionEffects(transaction, 1);
        });
        document.getElementById("confirm-import").disabled = true;
        if (!await saveState(previous)) {
          renderImportPreview();
          return;
        }
        closeImportPreview();
        renderApplication();
        showToast(result.transactions.length + (result.transactions.length === 1
          ? " movimentação importada." : " movimentações importadas.") +
          (result.skippedRows ? " " + result.skippedRows + (result.skippedRows === 1 ? " linha ignorada." : " linhas ignoradas.") : ""));
      }

      async function handleImportFile(event) {
        const input = event.currentTarget;
        const file = input.files && input.files[0];
        if (!file) return;
        try {
          await loadImportFile(file);
        } catch (error) {
          showToast("Não foi possível ler o arquivo: " + error.message);
        } finally {
          input.value = "";
        }
      }

      document.addEventListener("click", (event) => {
        const viewButton = event.target.closest("[data-view]");
        const viewLink = event.target.closest("[data-view-link]");
        const modalButton = event.target.closest("[data-open-modal]");
        const accountAction = event.target.closest("[data-account-action]");
        const transactionAction = event.target.closest("[data-transaction-action]");
        const userAction = event.target.closest("[data-user-action]");
        const recoveryAction = event.target.closest("[data-recovery-approve]");
        const planningAction = event.target.closest("[data-planning-action]");
        const classificationAction = event.target.closest("[data-classification-delete]");
        const dialogViewButton = event.target.closest("[data-dialog-view]");
        const authModeButton = event.target.closest("[data-auth-mode]");
        if (dialogViewButton) {
          closeHelpModal();
          closeNotificationsModal();
          showView(dialogViewButton.dataset.dialogView);
          return;
        }
        if (authModeButton) {
          showAuthMode(authModeButton.dataset.authMode);
          return;
        }
        if (userAction) {
          const userId = userAction.dataset.userId;
          if (userAction.dataset.userAction === "edit") openUserModal(userId);
          if (userAction.dataset.userAction === "delete") deleteUser(userId);
          if (userAction.dataset.userAction === "restore") restoreUser(userId);
          return;
        }
        if (recoveryAction) {
          approveRecovery(recoveryAction.dataset.recoveryApprove);
          return;
        }
        if (planningAction) {
          const action = planningAction.dataset.planningAction;
          const id = planningAction.dataset.planningId;
          if (action === "edit-budget") openPlanningModal("budget", id);
          if (action === "delete-budget") deleteBudget(id);
          if (action === "edit-goal") openPlanningModal("goal", id);
          if (action === "delete-goal") deleteGoal(id);
          return;
        }
        if (classificationAction) {
          removeClassification(classificationAction.dataset.classificationDelete, classificationAction.dataset.classificationName);
          return;
        }
        if (transactionAction) {
          if (transactionAction.dataset.transactionAction === "edit") openTransactionModal(transactionAction.dataset.transactionId);
          if (transactionAction.dataset.transactionAction === "delete") deleteTransaction(transactionAction.dataset.transactionId);
          return;
        }
        if (accountAction) {
          const accountName = accountAction.dataset.accountName;
          if (accountAction.dataset.accountAction === "edit") openModal("account", accountName);
          if (accountAction.dataset.accountAction === "delete") deleteAccount(accountName);
          return;
        }
        if (viewButton) showView(viewButton.dataset.view);
        if (viewLink) showView(viewLink.dataset.viewLink);
        if (modalButton) {
          closeHelpModal();
          closeNotificationsModal();
          openModal(modalButton.dataset.openModal);
        }
      });

      document.getElementById("top-add").addEventListener("click", () => openModal("expense"));
      document.getElementById("close-classification-modal").addEventListener("click", closeClassificationModal);
      document.getElementById("done-classification").addEventListener("click", closeClassificationModal);
      document.getElementById("classification-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "classification-modal-backdrop") closeClassificationModal();
      });
      document.getElementById("category-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = document.getElementById("new-category");
        if (await addClassification("category", input.value)) {
          input.value = "";
          input.focus();
        }
      });
      document.getElementById("tag-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = document.getElementById("new-tag");
        if (await addClassification("tag", input.value)) {
          input.value = "";
          input.focus();
        }
      });
      document.getElementById("help-button").addEventListener("click", openHelpModal);
      document.getElementById("notifications-button").addEventListener("click", openNotificationsModal);
      document.getElementById("close-help-modal").addEventListener("click", closeHelpModal);
      document.getElementById("close-notifications-modal").addEventListener("click", closeNotificationsModal);
      document.getElementById("help-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "help-modal-backdrop") closeHelpModal();
      });
      document.getElementById("notifications-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "notifications-modal-backdrop") closeNotificationsModal();
      });
      document.getElementById("profile-trigger").addEventListener("click", openProfileModal);
      document.getElementById("close-profile-modal").addEventListener("click", closeProfileModal);
      document.getElementById("profile-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "profile-modal-backdrop") closeProfileModal();
      });
      document.getElementById("profile-manage-users").addEventListener("click", () => {
        closeProfileModal();
        showView("settings");
      });
      document.getElementById("logout-button").addEventListener("click", async () => {
        try {
          await apiRequest("/api/auth/logout", { method: "POST", body: {} });
        } catch (error) {
          console.error("Falha ao encerrar a sessão no servidor:", error);
        }
        currentUser = null;
        adminUsers = [];
        recoveryRequests = [];
        state = { accounts: [], transactions: [], budgets: [], goals: [], categories: DEFAULT_CATEGORIES.slice(), tags: [], balance: 0, invested: 0, invoiceBalance: 0, onboardingDismissed: false, sampleProfile: false };
        document.querySelectorAll(".auth-form").forEach((form) => form.reset());
        document.getElementById("admin-code-result").hidden = true;
        document.getElementById("admin-code").textContent = "";
        renderUsers();
        renderRecoveryRequests();
        document.body.classList.add("auth-required");
        document.getElementById("auth-screen").hidden = false;
        closeProfileModal();
        showAuthMode("login", "Sessão encerrada.");
      });
      document.getElementById("create-user").addEventListener("click", () => openUserModal());
      document.getElementById("refresh-recoveries").addEventListener("click", async () => {
        try {
          await refreshAdminData();
        } catch (error) {
          showToast("Não foi possível carregar as solicitações: " + error.message);
        }
      });
      document.getElementById("copy-admin-code").addEventListener("click", async () => {
        const code = document.getElementById("admin-code").textContent;
        try {
          await navigator.clipboard.writeText(code);
          showToast("Código copiado.");
        } catch (error) {
          showToast("Não foi possível copiar. Selecione o código e copie manualmente.");
        }
      });
      document.getElementById("close-user-modal").addEventListener("click", closeUserModal);
      document.getElementById("cancel-user-modal").addEventListener("click", closeUserModal);
      document.getElementById("user-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "user-modal-backdrop") closeUserModal();
      });
      document.getElementById("user-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const name = document.getElementById("user-name").value.trim();
        const email = document.getElementById("user-email").value.trim();
        const role = document.getElementById("user-role").value;
        try {
          if (editingUserId) {
            const result = await apiRequest("/api/admin/users/" + encodeURIComponent(editingUserId), {
              method: "PUT",
              body: { name, email, role }
            });
            if (editingUserId === currentUser.id) currentUser = result.user;
            closeUserModal();
            await refreshAdminData();
            renderProfile();
            showToast("Conta atualizada.");
            return;
          }
          const result = await apiRequest("/api/admin/users", { method: "POST", body: { name, email, role } });
          closeUserModal();
          await refreshAdminData();
          showAdminCode("Código de ativação para " + result.user.email + ". Entregue-o ao usuário por um canal confiável.", result.setupCode);
        } catch (error) {
          showToast("Não foi possível salvar a conta: " + error.message);
        }
      });
      document.getElementById("new-budget").addEventListener("click", () => openPlanningModal("budget"));
      document.getElementById("new-goal").addEventListener("click", () => openPlanningModal("goal"));
      document.getElementById("close-planning-modal").addEventListener("click", closePlanningModal);
      document.getElementById("cancel-planning-modal").addEventListener("click", closePlanningModal);
      document.getElementById("planning-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "planning-modal-backdrop") closePlanningModal();
      });
      document.getElementById("close-import-modal").addEventListener("click", closeImportPreview);
      document.getElementById("cancel-import-modal").addEventListener("click", closeImportPreview);
      document.getElementById("import-preview-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "import-preview-backdrop") closeImportPreview();
      });
      document.getElementById("confirm-import").addEventListener("click", confirmImport);
      document.getElementById("import-account").addEventListener("change", renderImportPreview);
      document.getElementById("import-sheet").addEventListener("change", updateImportSheetSelection);
      document.getElementById("import-default-category").addEventListener("change", renderImportPreview);
      [
        "import-date-column",
        "import-description-column",
        "import-income-column",
        "import-expense-column",
        "import-counterparty-column",
        "import-payment-column",
        "import-category-column"
      ].forEach((id) => document.getElementById(id).addEventListener("change", renderImportPreview));
      document.getElementById("planning-form").addEventListener("submit", savePlanning);
      document.querySelectorAll(".type-switch button").forEach((button) => button.addEventListener("click", () => setType(button.dataset.type)));
      document.getElementById("close-modal").addEventListener("click", closeModal);
      document.getElementById("cancel-modal").addEventListener("click", closeModal);
      document.getElementById("modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "modal-backdrop") closeModal();
      });
      document.getElementById("cancel-confirmation").addEventListener("click", () => finishConfirmation(false));
      document.getElementById("accept-confirmation").addEventListener("click", () => finishConfirmation(true));
      document.getElementById("confirmation-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "confirmation-backdrop") finishConfirmation(false);
      });
      document.addEventListener("keydown", (event) => {
        const confirmationBackdrop = document.getElementById("confirmation-backdrop");
        if (confirmationBackdrop.classList.contains("open") && event.key === "Tab") {
          const cancelButton = document.getElementById("cancel-confirmation");
          const acceptButton = document.getElementById("accept-confirmation");
          if (event.shiftKey && document.activeElement === cancelButton) {
            event.preventDefault();
            acceptButton.focus();
          } else if (!event.shiftKey && document.activeElement === acceptButton) {
            event.preventDefault();
            cancelButton.focus();
          }
          return;
        }
        if (event.key !== "Escape") return;
        if (confirmationBackdrop.classList.contains("open")) {
          finishConfirmation(false);
          return;
        }
        closeModal();
        closeUserModal();
        closePlanningModal();
        closeProfileModal();
        closeHelpModal();
        closeNotificationsModal();
        closeImportPreview();
      });

      document.getElementById("entry-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const entryType = activeType;
        if (entryType !== "account" && !state.accounts.length) {
          showToast("Crie uma conta para este perfil antes de adicionar movimentações.");
          return;
        }
        if (!form.reportValidity()) return;
        const amount = Number(document.getElementById("entry-amount").value);
        if (!Number.isFinite(amount) || (entryType === "account" ? amount < 0 : amount <= 0)) {
          showToast(entryType === "account" ? "Informe um saldo igual ou maior que zero." : "Informe um valor maior que zero.");
          return;
        }
        if (entryType === "account") {
          const name = document.getElementById("entry-description").value.trim();
          if (!name) {
            showToast("Informe o nome da conta.");
            return;
          }
          const editingAccount = editingAccountName && state.accounts.find((account) => account.name === editingAccountName);
          const duplicate = state.accounts.some((account) =>
            account.name.toLocaleLowerCase() === name.toLocaleLowerCase() && account.name !== editingAccountName
          );
          if (duplicate) {
            showToast("Já existe uma conta com esse nome.");
            return;
          }
          const wasEditing = Boolean(editingAccount);
          const previous = cloneFinance();
          if (wasEditing) {
            const previousName = editingAccount.name;
            state.balance += amount - editingAccount.balance;
            editingAccount.name = name;
            editingAccount.balance = amount;
            state.transactions.forEach((transaction) => {
              if (transaction.account === previousName) transaction.account = name;
              else if (transaction.account && transaction.account.startsWith(previousName + " →")) {
                transaction.account = name + transaction.account.slice(previousName.length);
              }
            });
          } else {
            state.balance += amount;
            state.accounts.push({ name, balance: amount });
          }
          if (!await saveState(previous)) return;
          renderStats();
          renderAccounts();
          closeModal();
          showToast(wasEditing ? "Conta atualizada com sucesso." : "Conta criada com sucesso.");
          return;
        }
        const category = entryType === "contribution"
          ? document.getElementById("entry-asset").value
          : document.getElementById("entry-category").value;
        const sourceAccount = document.getElementById("entry-account").value;
        const account = entryType === "contribution" ? sourceAccount + " → Carteira de investimentos" : sourceAccount;
        const transactionIndex = editingTransactionId
          ? state.transactions.findIndex((item) => String(item.id) === editingTransactionId)
          : -1;
        if (editingTransactionId && transactionIndex < 0) {
          showToast("Não foi possível localizar essa movimentação.");
          return;
        }
        const previousTransaction = transactionIndex >= 0 ? state.transactions[transactionIndex] : null;
        const transaction = {
          id: transactionIndex >= 0 ? state.transactions[transactionIndex].id : Date.now(),
          description: document.getElementById("entry-description").value.trim(),
          category,
          account,
          date: document.getElementById("entry-date").value,
          amount: entryType === "income" ? amount : -amount,
          type: entryType,
          tags: entryType === "account" ? [] : Array.from(document.querySelectorAll('#entry-tag-options input[name="tags"]:checked'), (input) => input.value),
          counterparty: previousTransaction ? previousTransaction.counterparty || "" : "",
          paymentMethod: previousTransaction ? previousTransaction.paymentMethod || "" : ""
        };
        if (!transaction.description || !transaction.date) {
          showToast("Preencha a descrição e a data.");
          return;
        }
        const source = state.accounts.find((item) => item.name === sourceAccount);
        if (!source) {
          showToast("Selecione uma conta válida para esta movimentação.");
          return;
        }
        const previous = cloneFinance();
        const wasEditing = transactionIndex >= 0;
        if (wasEditing) {
          adjustTransactionEffects(state.transactions[transactionIndex], -1);
          state.transactions[transactionIndex] = transaction;
        } else {
          state.transactions.push(transaction);
        }
        adjustTransactionEffects(transaction, 1);
        if (!await saveState(previous)) return;
        renderMonthOptions();
        renderTransactionMonthOptions();
        renderStats();
        renderAccounts();
        renderBudgetAndGoals();
        renderMonthlySummary();
        renderStatement();
        closeModal();
        showToast(wasEditing
          ? "Movimentação atualizada e totais recalculados."
          : entryType === "contribution" ? "Aporte registrado e transferido para sua carteira." : "Lançamento salvo com sucesso.");
      });

      document.getElementById("dismiss-onboarding").addEventListener("click", async () => {
        const previous = cloneFinance();
        state.onboardingDismissed = true;
        if (!await saveState(previous)) return;
        document.getElementById("onboarding").hidden = true;
      });
      document.getElementById("filter-button").addEventListener("click", (event) => {
        const panel = document.getElementById("transaction-filter-panel");
        panel.hidden = !panel.hidden;
        event.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
      });
      document.getElementById("transaction-month-filter").addEventListener("change", (event) => {
        selectedTransactionMonth = event.currentTarget.value;
        renderStatement();
      });
      document.getElementById("clear-transaction-filters").addEventListener("click", () => {
        selectedTransactionMonth = "";
        document.getElementById("transaction-month-filter").value = "";
        renderStatement();
      });
      document.getElementById("dashboard-period-select").addEventListener("change", (event) => {
        selectedMonth = event.currentTarget.value;
        renderMonthlySummary();
      });
      document.getElementById("export-transactions").addEventListener("click", () => {
        const typeLabels = { expense: "Despesa", income: "Receita", contribution: "Aporte" };
        const header = ["Data", "Descrição", "Quem", "Pagamento", "Categoria", "Conta", "Tipo de movimentação", "Valor"];
        const transactions = statementTransactions();
        const csvRows = transactions.map((item) => [
          item.date,
          item.description,
          item.counterparty || "",
          item.paymentMethod || "",
          item.category,
          item.account,
          typeLabels[item.type] || "Não identificado",
          item.amount
        ]
          .map((value) => '"' + String(value).replace(/"/g, '""') + '"').join(";"));
        const blob = new Blob(["\ufeff" + [header.join(";")].concat(csvRows).join("\n")], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "movimentacoes-usvi.csv";
        link.click();
        URL.revokeObjectURL(url);
      });
      document.getElementById("export-pdf").addEventListener("click", () => {
        const transactions = statementTransactions();
        const totalFor = (type) => transactions.reduce((total, item) =>
          total + (item.type === type ? Math.abs(Number(item.amount) || 0) : 0), 0);
        const income = totalFor("income");
        const expenses = totalFor("expense");
        const contributions = totalFor("contribution");
        const result = income - expenses - contributions;
        const resultClass = result > 0 ? "positive" : result < 0 ? "negative" : "";
        const resultLabel = (result > 0 ? "+ " : result < 0 ? "− " : "") + money(Math.abs(result));
        const period = selectedTransactionMonth ? monthLabel(selectedTransactionMonth) : "Todos os meses";
        const generatedAt = new Intl.DateTimeFormat("pt-BR", {
          dateStyle: "short",
          timeStyle: "short"
        }).format(new Date());
        const userName = currentUser ? currentUser.name : "Usuário";
        document.getElementById("statement-print-header").innerHTML =
          '<div class="statement-print-brand"><span class="statement-print-mark">U</span><div><strong>Usvi</strong>' +
          '<small>Suas Finanças em equilíbrio</small></div></div><div class="statement-print-title">' +
          '<div><p>EXTRATO FINANCEIRO</p><h1>Movimentações</h1><span>Período: ' + escapeHtml(period) +
          '</span></div><div class="statement-print-meta"><strong>' + escapeHtml(userName) +
          '</strong><span>Gerado em ' + escapeHtml(generatedAt) + '</span></div></div>' +
          '<div class="statement-print-summary"><article><small>Movimentações</small><strong>' +
          transactions.length + '</strong></article><article><small>Receitas</small><strong class="positive">' +
          money(income) + '</strong></article><article><small>Despesas</small><strong class="negative">' +
          money(expenses) + '</strong></article><article><small>Aportes</small><strong>' +
          money(contributions) + '</strong></article><article><small>Resultado do período</small><strong class="' +
          resultClass + '">' + resultLabel + '</strong></article></div>';
        const previousTitle = document.title;
        document.title = "Extrato Usvi - " + period;
        document.body.classList.add("statement-print-mode");
        window.addEventListener("afterprint", () => {
          document.body.classList.remove("statement-print-mode");
          document.title = previousTitle;
          showToast('Na janela de impressão, escolha "Salvar como PDF" para baixar o extrato.');
        }, { once: true });
        window.print();
      });
      document.getElementById("pay-invoice").addEventListener("click", () => showToast("Pagamento de fatura: conecte uma conta para continuar."));
      document.getElementById("manage-categories").addEventListener("click", openClassificationModal);
      document.getElementById("theme-toggle").addEventListener("click", () => {
        const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        const saved = setTheme(nextTheme, true);
        showToast(saved
          ? (nextTheme === "dark" ? "Modo escuro ativado." : "Modo claro ativado.")
          : "Tema alterado, mas não foi possível salvar a preferência neste navegador.");
      });
      document.getElementById("import-file").addEventListener("click", () => document.getElementById("file-input").click());
      document.getElementById("file-input").addEventListener("change", handleImportFile);
      document.getElementById("clear-data").addEventListener("click", async () => {
        if (!await confirmAction("Limpar dados", "Limpar todos os dados financeiros desta conta? Esta ação não pode ser desfeita.", "Limpar dados")) return;
        const previous = cloneFinance();
        state = { accounts: [], transactions: [], budgets: [], goals: [], categories: DEFAULT_CATEGORIES.slice(), tags: [], balance: 0, invested: 0, invoiceBalance: 0, onboardingDismissed: false, sampleProfile: false };
        if (!await saveState(previous)) return;
        renderApplication();
        showToast("Dados financeiros desta conta foram removidos.");
      });

      document.getElementById("setup-admin-form").addEventListener("submit", (event) => submitAuthForm(event, "setup"));
      document.getElementById("login-form").addEventListener("submit", (event) => submitAuthForm(event, "login"));
      document.getElementById("recovery-request-form").addEventListener("submit", (event) => submitAuthForm(event, "recovery"));
      document.getElementById("activate-form").addEventListener("submit", (event) => submitAuthForm(event, "activate"));
      document.getElementById("reset-password-form").addEventListener("submit", (event) => submitAuthForm(event, "reset"));
      initializePasswordVisibility();
      window.setInterval(renderDateGreeting, 60 * 1000);
      initializeApp();
    }());
  