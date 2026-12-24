
    (function () {
      "use strict";
      const DEFAULT_CATEGORIES = ["Alimentação", "Moradia", "Transporte", "Lazer", "Saúde", "Salário", "Outros"];
      let state = { accounts: [], cards: [], cardInvoices: [], transactions: [], budgets: [], goals: [], tagBudgets: [], monthlyExpenseLimit: 0, categories: DEFAULT_CATEGORIES.slice(), tags: [], balance: 0, invested: 0, invoiceBalance: 0, onboardingDismissed: false, sampleProfile: false };
      let currentUser = null;
      let adminUsers = [];
      let recoveryRequests = [];
      let activeType = "expense";
      let editingAccountName = null;
      let editingTransactionId = null;
      let editingCardId = null;
      let activeInvoiceCardId = null;
      let activePaymentCardId = null;
      let activePaymentMonth = null;
      let manualInvoiceCardId = null;
      let editingUserId = null;
      let planningType = null;
      let editingBudgetId = null;
      let editingGoalId = null;
      let classificationReturnTarget = null;
      let editingTagBudgetId = null;
      let activeTagBudgetType = "expense";
      let selectedTagBudgetMonth = "";
      let selectedMonth = "";
      let selectedTransactionMonth = "";
      let statementEmailCooldownUntil = 0;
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
        const themeShortcut = document.getElementById("theme-toggle-shortcut");
        if (themeShortcut) {
          const label = isDark ? "Ativar modo claro" : "Ativar modo escuro";
          themeShortcut.setAttribute("aria-pressed", String(isDark));
          themeShortcut.setAttribute("aria-label", label);
          themeShortcut.title = label;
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
        if (!response.ok) {
          const error = new Error(payload.error || payload.message || "Falha na requisição.");
          error.retryAfter = payload.retryAfter;
          throw error;
        }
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
          recovery: ["Recuperar senha", "Use somente se sua conta já foi ativada. Solicite a recuperação; um administrador precisa aprovar e entregar o código. O aplicativo não envia e-mails."],
          activate: ["Primeiro acesso: criar senha", "Use o código de ativação recebido do administrador para criar sua senha. Se já tem conta e esqueceu a senha, volte e escolha “Esqueci a senha”."],
          reset: ["Redefinir senha", "Este caminho é para uma conta já ativa. Informe o código de recuperação aprovado e entregue pelo administrador. Para primeiro acesso, volte e escolha “Primeiro acesso? Tenho um código”."]
        };
        document.getElementById("auth-title").textContent = headings[mode][0];
        document.getElementById("auth-description").textContent = headings[mode][1];
        setAuthMessage(message, isError);
      }

      async function saveState(previousState, saveButton) {
        if (!previousState) {
          showToast("Não foi possível salvar: estado anterior ausente.");
          return false;
        }
        const buttonLabel = saveButton ? saveButton.textContent : "";
        const buttonWasDisabled = saveButton ? saveButton.disabled : false;
        if (saveButton) {
          saveButton.disabled = true;
          saveButton.textContent = "Salvando...";
          saveButton.setAttribute("aria-busy", "true");
        }
        try {
          state.invoiceBalance = getInvoiceBalance();
          await apiRequest("/api/me/finance", { method: "PUT", body: state });
          renderNotifications();
          return true;
        } catch (error) {
          state = previousState;
          renderApplication();
          showToast("Não foi possível salvar: " + error.message);
          return false;
        } finally {
          if (saveButton) {
            saveButton.textContent = buttonLabel;
            saveButton.disabled = buttonWasDisabled;
            saveButton.removeAttribute("aria-busy");
          }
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

      function capitalizeFirstLetter(value) {
        const text = String(value || "").trim();
        return text ? text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1) : "";
      }

      function capitalizeInput(input) {
        const value = String(input.value || "");
        const withoutLeadingWhitespace = value.replace(/^\s+/, "");
        const leadingWhitespace = value.slice(0, value.length - withoutLeadingWhitespace.length);
        input.value = withoutLeadingWhitespace
          ? leadingWhitespace + withoutLeadingWhitespace.charAt(0).toLocaleUpperCase("pt-BR") + withoutLeadingWhitespace.slice(1)
          : value;
      }

      function transactionTags(transaction) {
        let tags = Array.isArray(transaction.tags)
          ? transaction.tags.filter((tag) => typeof tag === "string")
          : typeof transaction.tags === "string" ? [transaction.tags] : [];
        if (!tags.length && typeof transaction.tag === "string") tags = [transaction.tag];
        if (!tags.length && (transaction.type === "expense" || transaction.type === "income")) {
          // Older transactions only have a category; use it for the unified classification.
          tags = [String(transaction.category || "").trim() || "Outros"];
        }
        return uniqueNames(tags);
      }

      function availableCategories() {
        return uniqueNames(state.categories.concat(
          state.transactions.map((transaction) => transaction.category),
          state.budgets.map((budget) => budget.category)
        ));
      }

      function renderClassificationOptions() {
        const categories = availableCategories();
        const entryClassifications = uniqueNames(categories.concat(state.tags));
        [
          ["entry-category", "Outros", entryClassifications],
          ["budget-category", "Alimentação", categories],
          ["import-default-category", "Outros", categories]
        ].forEach(([id, fallback, options]) => {
          const select = document.getElementById(id);
          const selected = select.value;
          select.replaceChildren();
          options.forEach((category) => {
            const option = document.createElement("option");
            option.value = category;
            option.textContent = category;
            select.appendChild(option);
          });
          if (id === "entry-category") {
            const addOption = document.createElement("option");
            addOption.value = "__add_classification__";
            addOption.textContent = "＋ Adicionar nova tag";
            addOption.className = "add-classification-option";
            select.appendChild(addOption);
          }
          select.value = options.includes(selected) ? selected : options.includes(fallback) ? fallback : options[0];
          if (id === "entry-category") select.dataset.previousValue = select.value;
        });
      }

      function renderClassificationManager() {
        const list = document.getElementById("classification-list");
        list.replaceChildren();
        const items = uniqueNames(state.categories.concat(state.tags));
        if (!items.length) {
          const empty = document.createElement("div");
          empty.className = "empty-note";
          empty.textContent = "Nenhum nome cadastrado.";
          list.appendChild(empty);
          return;
        }
        items.forEach((name) => {
          const inUse = state.transactions.some((transaction) =>
            transaction.category === name || transactionTags(transaction).includes(name)) ||
            state.budgets.some((budget) => budget.category === name) ||
            state.tagBudgets.some((budget) => budget.tag === name);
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
          remove.disabled = inUse || state.categories.length === 1 && state.categories.includes(name);
          remove.dataset.classificationDelete = "unified";
          remove.dataset.classificationName = name;
          remove.setAttribute("aria-label", "Remover " + name);
          if (state.categories.length === 1 && state.categories.includes(name)) {
            remove.title = "Mantenha pelo menos um nome.";
          }
          row.append(label, remove);
          list.appendChild(row);
        });
      }

      function openClassificationModal(target) {
        renderClassificationOptions();
        renderClassificationManager();
        classificationReturnTarget = target === "entry" || target === "tag-budget" ? target : null;
        document.getElementById("classification-modal-backdrop").classList.add("open");
        document.getElementById("new-classification").focus();
      }

      function closeClassificationModal() {
        document.getElementById("classification-modal-backdrop").classList.remove("open");
      }

      async function addClassification(value) {
        const name = capitalizeFirstLetter(value);
        const items = uniqueNames(state.categories.concat(state.tags));
        if (!name || name.length > 80) {
          showToast("Informe um nome válido com até 80 caracteres.");
          return false;
        }
        if (items.some((item) => item.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"))) {
          showToast("Já existe um nome com esse texto.");
          return false;
        }
        if (state.tags.length >= 100) {
          showToast("O limite de nomes foi atingido.");
          return false;
        }
        const previous = cloneFinance();
        state.tags.push(name);
        if (!await saveState(previous)) return false;
        renderClassificationOptions();
        renderClassificationManager();
        if (classificationReturnTarget === "entry") {
          document.getElementById("entry-category").value = name;
        }
        if (classificationReturnTarget === "tag-budget") {
          renderTagBudgetTagOptions(name);
        }
        showToast("Nome adicionado.");
        return true;
      }

      function toggleTheme() {
        const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        const saved = setTheme(nextTheme, true);
        showToast(saved
          ? (nextTheme === "dark" ? "Modo escuro ativado." : "Modo claro ativado.")
          : "Tema alterado, mas não foi possível salvar a preferência neste navegador.");
      }

      async function removeClassification(name) {
        if (state.categories.length === 1 && state.categories.includes(name)) {
          showToast("Mantenha pelo menos um nome.");
          return;
        }
        const inUse = state.transactions.some((transaction) =>
          transaction.category === name || transactionTags(transaction).includes(name)) ||
          state.budgets.some((budget) => budget.category === name) ||
          state.tagBudgets.some((budget) => budget.tag === name);
        if (inUse) {
          showToast("Não é possível remover este item enquanto estiver em uso.");
          return;
        }
        const previous = cloneFinance();
        state.categories = state.categories.filter((item) => item !== name);
        state.tags = state.tags.filter((item) => item !== name);
        if (!await saveState(previous)) return;
        renderClassificationOptions();
        renderClassificationManager();
        showToast("Nome removido.");
      }

      async function refreshAdminData() {
        if (!currentUser || currentUser.role !== "admin") return;
        const [usersResponse, requestsResponse] = await Promise.all([
          apiRequest("/api/admin/users"),
          apiRequest("/api/admin/recovery-requests")
        ]);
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
          cards: [],
          cardInvoices: [],
          transactions: [],
          budgets: [],
          goals: [],
          tagBudgets: [],
          monthlyExpenseLimit: 0,
          categories: DEFAULT_CATEGORIES.slice(),
          tags: [],
          balance: 0,
          invested: 0,
          invoiceBalance: 0,
          onboardingDismissed: false,
          sampleProfile: false
        }, session.finance);
        const previousState = cloneFinance();
        let needsClassificationSave = false;
        state.transactions = (Array.isArray(state.transactions) ? state.transactions : []).map((transaction) => {
          const isUnifiedClassification = transaction.type === "expense" || transaction.type === "income";
          const category = isUnifiedClassification
            ? String(transaction.category || "").trim() || "Outros"
            : transaction.category;
          const hasStoredTags = Array.isArray(transaction.tags)
            ? transaction.tags.some((tag) => typeof tag === "string" && tag.trim())
            : typeof transaction.tags === "string" && transaction.tags.trim();
          const hasLegacyTag = typeof transaction.tag === "string" && transaction.tag.trim();
          if (isUnifiedClassification && (category !== transaction.category || (!hasStoredTags && !hasLegacyTag))) {
            needsClassificationSave = true;
          }
          const card = transaction.type === "expense" && transaction.cardId
            ? getCardById(transaction.cardId)
            : null;
          const account = card && card.mode === "tracked"
            ? "Cartão · " + card.name
            : transaction.account;
          if (account !== transaction.account) needsClassificationSave = true;
          return Object.assign({}, transaction, {
            category,
            account,
            tags: transactionTags(Object.assign({}, transaction, { category }))
          });
        });
        const registeredTags = Array.isArray(state.tags) ? state.tags : [];
        const allTags = uniqueNames(registeredTags.concat(
          state.transactions.reduce((allTags, transaction) => allTags.concat(transaction.tags), [])
        ));
        state.tags = allTags.slice(0, 100);
        if (JSON.stringify(registeredTags) !== JSON.stringify(state.tags)) needsClassificationSave = true;
        renderApplication();
        document.body.classList.remove("auth-required");
        document.getElementById("auth-screen").hidden = true;
        // Keep optional external requests from delaying the first app render.
        if (needsClassificationSave) void saveState(previousState);
        void refreshAdminData().catch((error) => {
          console.error("Falha ao carregar dados administrativos:", error);
          showToast("Não foi possível carregar a administração: " + error.message);
        });
      }

      async function initializeApp() {
        try {
          const bootstrap = await apiRequest("/api/bootstrap");
          if (bootstrap.setupRequired) {
            showAuthMode("setup");
            return;
          }
          if (bootstrap.session) {
            await enterApp(bootstrap.session);
            return;
          }
          showAuthMode("login");
        } catch (error) {
          showAuthMode("login", error.message, true);
        }
      }

      async function submitAuthForm(event, mode) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const submitButton = form.querySelector('button[type="submit"]');
        const originalButtonText = submitButton.textContent;
        const loadingLabels = {
          setup: "Criando conta...",
          login: "Entrando...",
          recovery: "Enviando...",
          activate: "Criando senha...",
          reset: "Redefinindo..."
        };
        submitButton.disabled = true;
        submitButton.classList.add("is-loading");
        submitButton.textContent = loadingLabels[mode];
        submitButton.setAttribute("aria-busy", "true");
        form.setAttribute("aria-busy", "true");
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
        } finally {
          submitButton.disabled = false;
          submitButton.classList.remove("is-loading");
          submitButton.textContent = originalButtonText;
          submitButton.removeAttribute("aria-busy");
          form.removeAttribute("aria-busy");
        }
      }

      function money(value) {
        return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
      }

      function formatMoneyInput(input) {
        const caret = input.selectionStart;
        const originalLength = input.value.length;
        const rawDigits = input.value.replace(/\D/g, "");
        const digits = rawDigits.replace(/^0+(?=\d)/, "");
        const rawDigitsBeforeCaret = input.value.slice(0, caret).replace(/\D/g, "").length;
        if (!digits) {
          input.value = "";
          return;
        }
        const padded = digits.padStart(3, "0");
        const whole = padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
        input.value = whole + "," + padded.slice(-2);
        if (caret !== null) {
          let position = input.value.length;
          if (caret !== originalLength) {
            const leadingZeros = rawDigits.length - digits.length;
            const digitsBeforeCaret = Math.max(0, rawDigitsBeforeCaret - leadingZeros);
            const targetDigitCount = Math.min(digitsBeforeCaret + padded.length - digits.length, padded.length);
            position = 0;
            let countedDigits = 0;
            while (position < input.value.length && countedDigits < targetDigitCount) {
              if (/\d/.test(input.value[position])) countedDigits += 1;
              position += 1;
            }
          }
          input.setSelectionRange(position, position);
        }
      }

      function setMoneyInput(id, value) {
        const input = document.getElementById(id);
        if (value === "" || value === null || value === undefined) {
          input.value = "";
          return;
        }
        const amount = Number(value);
        if (!Number.isFinite(amount)) {
          input.value = "";
          return;
        }
        input.value = String(Math.round(Math.abs(amount) * 100));
        formatMoneyInput(input);
      }

      function readMoneyInput(id) {
        return Number(document.getElementById(id).value.replace(/\./g, "").replace(",", "."));
      }

      document.querySelectorAll("[data-money]").forEach((input) =>
        input.addEventListener("input", () => formatMoneyInput(input)));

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
        if (transaction.type === "expense" && transaction.cardId) return "";
        const account = String(transaction.account || "");
        const contributionSuffix = " → Carteira de investimentos";
        return transaction.type === "contribution" && account.endsWith(contributionSuffix)
          ? account.slice(0, -contributionSuffix.length)
          : account;
      }

      function getTransactionAccountLabel(transaction) {
        if (transaction.type === "expense" && transaction.cardId) {
          const card = getCardById(transaction.cardId);
          if (card) return "Cartão · " + card.name;
        }
        return transaction.account || "Carteira";
      }

      function getInvestmentChange(transaction) {
        const amount = Math.abs(Number(transaction.amount) || 0);
        if (transaction.type === "contribution") return amount;
        if (transaction.type === "withdrawal") return -amount;
        return 0;
      }

      function getAssetKey(name, category) {
        return String(category || "Outros investimentos").trim() + "\u0000" +
          String(name || "").trim().toLocaleLowerCase();
      }

      function getAssetBalance(name, category, excludedTransactionId) {
        const key = getAssetKey(name, category);
        return state.transactions.reduce((total, item) => {
          if (String(item.id) === String(excludedTransactionId) ||
              (item.type !== "contribution" && item.type !== "withdrawal") ||
              getAssetKey(item.description, item.category) !== key) return total;
          return total + getInvestmentChange(item);
        }, 0);
      }

      function getCardById(cardId) {
        return state.cards.find((card) => String(card.id) === String(cardId));
      }

      function invoiceMonthFor(card, date) {
        const parts = String(date || "").split("-").map(Number);
        if (parts.length !== 3 || !parts.every(Number.isFinite)) return String(date || "").slice(0, 7);
        let year = parts[0];
        let month = parts[1];
        if (parts[2] > Number(card.closingDay)) {
          month += 1;
          if (month > 12) {
            month = 1;
            year += 1;
          }
        }
        return year + "-" + String(month).padStart(2, "0");
      }

      function getCardInvoiceMonths(card) {
        const months = new Set();
        if (card.mode === "manual") {
          state.cardInvoices.filter((invoice) => String(invoice.cardId) === String(card.id))
            .forEach((invoice) => months.add(invoice.month));
        } else {
          state.transactions.filter((item) => String(item.cardId) === String(card.id) &&
            (item.type === "expense" || item.type === "cardPayment"))
            .forEach((item) => months.add(item.invoiceMonth || invoiceMonthFor(card, item.date)));
        }
        return Array.from(months).filter(Boolean).sort((a, b) => b.localeCompare(a));
      }

      function getCardInvoiceData(card, month) {
        const payments = state.transactions.filter((item) =>
          item.type === "cardPayment" && String(item.cardId) === String(card.id) &&
          (item.invoiceMonth || invoiceMonthFor(card, item.date)) === month);
        const rows = [];
        let total = 0;
        if (card.mode === "manual") {
          const invoice = state.cardInvoices.find((item) =>
            String(item.cardId) === String(card.id) && item.month === month);
          if (invoice) {
            total = Number(invoice.amount) || 0;
            rows.push({ date: month + "-01", description: "Fatura informada manualmente", category: "Fatura", amount: total });
          }
        } else {
          state.transactions.filter((item) =>
            item.type === "expense" && String(item.cardId) === String(card.id) &&
            (item.invoiceMonth || invoiceMonthFor(card, item.date)) === month)
            .forEach((item) => {
              const amount = Math.abs(Number(item.amount) || 0);
              total += amount;
              rows.push({ date: item.date, description: item.description, category: item.category, amount });
            });
        }
        const paid = payments.reduce((sum, item) => {
          const amount = Math.abs(Number(item.amount) || 0);
          rows.push({ date: item.date, description: item.description, category: "Pagamento", amount: -amount });
          return sum + amount;
        }, 0);
        return { total, paid, outstanding: Math.max(0, total - paid), rows };
      }

      function cardInvoiceCoversPayments(previousTransaction, nextTransaction) {
        const affected = new Map();
        [previousTransaction, nextTransaction].forEach((transaction) => {
          if (!transaction || transaction.type !== "expense" || !transaction.cardId) return;
          const card = getCardById(transaction.cardId);
          if (!card) {
            affected.set(String(transaction.cardId) + "|", { card: null, month: "" });
            return;
          }
          const month = transaction.invoiceMonth || invoiceMonthFor(card, transaction.date);
          const key = String(transaction.cardId) + "|" + month;
          if (!affected.has(key)) affected.set(key, { card, month });
        });
        return Array.from(affected.values()).every(({ card, month }) => {
          if (!card) return false;
          const invoice = getCardInvoiceData(card, month);
          let total = invoice.total;
          if (previousTransaction && previousTransaction.type === "expense" &&
              String(previousTransaction.cardId) === String(card.id) &&
              (previousTransaction.invoiceMonth || invoiceMonthFor(card, previousTransaction.date)) === month) {
            total -= Math.abs(Number(previousTransaction.amount) || 0);
          }
          if (nextTransaction && nextTransaction.type === "expense" &&
              String(nextTransaction.cardId) === String(card.id) &&
              (nextTransaction.invoiceMonth || invoiceMonthFor(card, nextTransaction.date)) === month) {
            total += Math.abs(Number(nextTransaction.amount) || 0);
          }
          return total + 0.005 >= invoice.paid;
        });
      }

      function getInvoiceBalance() {
        return state.cards.reduce((total, card) => total + getCardInvoiceMonths(card).reduce((sum, month) =>
          sum + getCardInvoiceData(card, month).outstanding, 0), 0);
      }

      function adjustTransactionEffects(transaction, direction) {
        const amount = transaction.amount * direction;
        if (transaction.type === "expense" && transaction.cardId) {
          state.invested += direction * getInvestmentChange(transaction);
          return;
        }
        state.balance += amount;
        const accountName = getTransactionAccountName(transaction);
        const source = state.accounts.find((item) => item.name === accountName);
        if (source) source.balance += amount;
        state.invested += direction * getInvestmentChange(transaction);
      }

      function renderTransactions(targetId, limit, monthKey) {
        const target = document.getElementById(targetId);
        const transactions = state.transactions
          .map((item, index) => ({ item, index }))
          .filter(({ item }) => !monthKey || String(item.date).slice(0, 7) === monthKey)
          .sort((a, b) => b.item.date.localeCompare(a.item.date) || b.index - a.index)
          .map(({ item }) => item);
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
           '</h3>' + renderTransactionDateGroups(items) + '</section>'
          ).join("");
          return;
        }
        target.innerHTML = renderTransactionDateGroups(rows);
       }

       function renderTransactionDateGroups(rows) {
        const groups = new Map();
        rows.forEach((item) => {
          const key = String(item.date);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(item);
        });
        return Array.from(groups.entries()).map(([date, items]) =>
          '<section class="transaction-date-group"><h4 class="transaction-date-heading">' +
          '<time datetime="' + escapeHtml(date) + '">' + escapeHtml(dateLabel(date)) + '</time>' +
          '</h4>' + renderTransactionTable(items) + '</section>'
        ).join("");
      }

      function renderTransactionTable(rows) {
        return '<table class="transactions-table"><thead><tr><th>Movimentação</th><th>Conta / destino</th><th style="text-align:right">Valor</th><th>Ações</th></tr></thead><tbody>' +
          rows.map((item) => {
            const tags = transactionTags(item);
            const icon = item.type === "income" || item.type === "withdrawal" ? "↙" : item.type === "contribution" ? "◈" : "↗";
            const iconHtml = item.type === "cardPayment"
              ? '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.5 3.5h8l3 3v14h-11z"></path><path d="M14.5 3.5v3h3"></path><path d="M9.5 11h5M9.5 15h3"></path><path d="M13.5 10.5c-.4-.7-1.1-1-2-1-1.1 0-2 .6-2 1.5s.9 1.5 2 1.5 2 .6 2 1.5-.9 1.5-2 1.5c-.9 0-1.6-.3-2-1"></path><path d="M11.5 8.5v10"></path></svg>'
              : icon;
            const iconClass = item.type === "expense" ? " expense" : item.type === "income" ? " income" : "";
            const signClass = item.amount > 0 ? "positive" : item.type === "contribution" ? "" : "negative";
            const transactionId = escapeHtml(String(item.id));
            const description = escapeHtml(item.description);
            const details = [
              item.type === "contribution" ? "Aporte · não é despesa de consumo" :
                item.type === "withdrawal" ? "Retirada · transferência da carteira, não é receita" :
                  item.type === "cardPayment" ? "Pagamento de fatura · não é nova despesa de consumo" :
                    item.cardId ? "Compra no cartão · compõe a fatura" :
                  item.type === "income" ? "Entrada" : "Saída",
              item.counterparty ? "Quem: " + escapeHtml(item.counterparty) : "",
              item.paymentMethod ? "Pagamento: " + escapeHtml(item.paymentMethod) : ""
            ].filter(Boolean).join(" · ");
            const accountLabel = escapeHtml(getTransactionAccountLabel(item));
            const categoryName = String(item.category || "").trim();
            const categoryKey = categoryName.toLocaleLowerCase("pt-BR");
            const additionalTags = tags.filter((tag) =>
              String(tag).trim().toLocaleLowerCase("pt-BR") !== categoryKey);
            const metadata = [
              '<span class="category-pill">' + escapeHtml(categoryName) + '</span>',
              additionalTags.length
                ? '<span class="transaction-tags">Tags: ' + additionalTags.map(escapeHtml).join(", ") + '</span>'
                : "",
              '<span class="transaction-account-mobile">Conta: ' + accountLabel + '</span>'
            ].filter(Boolean).join("");
            const actions = item.type === "cardPayment"
              ? '<button type="button" class="secondary-button" data-transaction-action="delete" data-transaction-id="' + transactionId + '" aria-label="Excluir pagamento ' + description + '">Desfazer</button>'
              : '<button type="button" class="secondary-button" data-transaction-action="edit" data-transaction-id="' + transactionId + '" aria-label="Editar movimentação ' + description + '">Editar</button><button type="button" class="secondary-button" data-transaction-action="delete" data-transaction-id="' + transactionId + '" aria-label="Excluir movimentação ' + description + '">Excluir</button>';
            return "<tr><td><div class=\"transaction-name\"><span class=\"transaction-icon" + iconClass + "\">" + iconHtml + "</span><span class=\"transaction-copy\"><span class=\"transaction-title\">" + description + "</span><small class=\"transaction-sub\">" + details + "</small><span class=\"transaction-meta\">" + metadata + "</span></span></div></td><td>" + accountLabel + "</td><td class=\"amount " + signClass + "\">" + (item.amount > 0 ? "+ " : "− ") + money(Math.abs(item.amount)) + "</td><td class=\"transaction-actions-cell\"><div class=\"transaction-actions\">" + actions + "</div></td></tr>";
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

      function dateLabel(dateValue) {
        const parts = String(dateValue).split("-").map(Number);
        if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return dateValue;
        const date = new Date(parts[0], parts[1] - 1, parts[2]);
        const label = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long" }).format(date);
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
        const orderedMonths = availableMonthKeys();
        if (!orderedMonths.includes(selectedMonth)) selectedMonth = currentMonthKey();
        const options = orderedMonths.map((month) =>
          '<option value="' + escapeHtml(month) + '">' + escapeHtml(monthLabel(month)) + '</option>'
        ).join("");
        const select = document.getElementById("dashboard-period-select");
        select.innerHTML = options;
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
        const withdrawals = monthTransactions.reduce((total, item) =>
          total + (item.type === "withdrawal" ? Math.abs(Number(item.amount) || 0) : 0), 0);
        const cashExpenses = monthTransactions.reduce((total, item) =>
          total + (item.type === "expense" && !item.cardId ? Math.abs(Number(item.amount) || 0) : 0), 0);
        const cardPayments = monthTransactions.reduce((total, item) =>
          total + (item.type === "cardPayment" ? Math.abs(Number(item.amount) || 0) : 0), 0);
        const cashChange = income - cashExpenses - cardPayments - contributions + withdrawals;
        const formattedMonth = monthLabel(selectedMonth);
        const cashChangeValue = document.getElementById("monthly-cash-change-value");

        document.getElementById("monthly-summary-title").textContent = "Resumo de " + formattedMonth;
        document.getElementById("monthly-income-value").textContent = money(income);
        document.getElementById("monthly-expense-value").textContent = money(expenses);
        document.getElementById("monthly-contribution-value").textContent = money(contributions - withdrawals);
        cashChangeValue.textContent = (cashChange > 0 ? "+ " : cashChange < 0 ? "− " : "") + money(Math.abs(cashChange));
        cashChangeValue.classList.toggle("positive", cashChange > 0);
        cashChangeValue.classList.toggle("negative", cashChange < 0);
        document.getElementById("monthly-transactions-title").textContent = "Movimentações de " + formattedMonth;
        document.getElementById("monthly-transactions-caption").textContent =
          monthTransactions.length + (monthTransactions.length === 1 ? " movimentação no período" : " movimentações no período");
        renderMonthlyFlowChart();
        renderTagBudgetDashboard();
        renderTransactions("recent-transactions", 13, selectedMonth);
      }

      function renderCategoryBreakdown(type, month) {
        const isExpense = type === "expense";
        const amounts = new Map();
        state.transactions.forEach((transaction) => {
          if (transaction.type !== type || String(transaction.date).slice(0, 7) !== month) return;
          const category = String(transaction.category || "").trim() || "Sem categoria";
          amounts.set(category, (amounts.get(category) || 0) + Math.abs(Number(transaction.amount) || 0));
        });
        const ranked = Array.from(amounts.entries())
          .filter((entry) => entry[1] > 0)
          .sort((left, right) => right[1] - left[1]);
        const total = totalForMonth(type, month);
        const formattedMonth = monthLabel(month);
        document.getElementById("category-breakdown-title").textContent =
          isExpense ? "Despesas por categoria" : "Receitas por categoria";
        document.getElementById("category-breakdown-caption").textContent =
          "Distribuição por categoria em " + formattedMonth + ".";
        document.getElementById("category-breakdown-total-label").textContent =
          isExpense ? "Total de despesas" : "Total de receitas";
        document.getElementById("category-breakdown-total").textContent = money(total);
        const target = document.getElementById("category-breakdown-list");
        target.classList.toggle("expense-breakdown", isExpense);
        target.classList.toggle("income-breakdown", !isExpense);
        if (!ranked.length) {
          target.innerHTML = '<div class="category-breakdown-empty">Ainda não há ' +
            (isExpense ? "despesas" : "receitas") + " em " + escapeHtml(formattedMonth) + '.</div>';
          return;
        }
        const maximum = ranked[0][1];
        target.innerHTML = ranked.map(([category, value]) => {
          const width = value / maximum * 100;
          return '<article class="category-breakdown-row" aria-label="' + escapeHtml(category) + ": " +
            escapeHtml(money(value)) + '"><div class="category-breakdown-row-head"><span>' +
            escapeHtml(category) + '</span><strong>' + money(value) + '</strong></div><div class="category-breakdown-track">' +
            '<i class="category-breakdown-bar" style="width:' + width.toFixed(1) + '%"></i></div></article>';
        }).join("");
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
                total + (item.type === "income" || item.type === "withdrawal"
                  ? Math.abs(Number(item.amount) || 0) : 0), 0),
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
        emptyNote.textContent = "Não há entradas, retiradas ou despesas nos seis meses selecionados.";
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

      function renderAllocationChart(chartId = "allocation-donut", listId = "allocation-list", emptyNoteId = "empty-allocation-chart-note") {
        const chart = document.getElementById(chartId);
        const list = document.getElementById(listId);
        if (!chart || !list) return;
        const chartBody = chart.closest(".allocation-body");
        const emptyNote = document.getElementById(emptyNoteId);
        const sampleAllocations = [
          { category: "Ações", amount: 43 },
          { category: "Renda fixa", amount: 26 },
          { category: "FIIs", amount: 17 },
          { category: "Outros", amount: 14 }
        ];
        const allocationTotals = new Map();

        if (!state.sampleProfile) {
          state.transactions.forEach((item) => {
            if (item.type !== "contribution" && item.type !== "withdrawal") return;
            const amount = Math.abs(Number(item.amount) || 0);
            if (!amount) return;
            const category = String(item.category || "").trim() || "Outros investimentos";
            const direction = item.type === "contribution" ? 1 : -1;
            allocationTotals.set(category, (allocationTotals.get(category) || 0) + direction * amount);
          });
        }

        const allocations = state.sampleProfile
          ? sampleAllocations
          : Array.from(allocationTotals, ([category, amount]) => ({ category, amount }))
            .filter((item) => item.amount > 0)
            .sort((left, right) => right.amount - left.amount);
        const total = allocations.reduce((sum, item) => sum + item.amount, 0);
        chartBody.hidden = total <= 0;
        emptyNote.hidden = total > 0;
        emptyNote.textContent = "Nenhum saldo líquido de aportes disponível para distribuir por classe.";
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
        chart.style.background = "transparent";
        chart.setAttribute("aria-label", "Alocação: " + segments.map((segment) =>
          segment.category + " " + Math.round(segment.percentage) + "%"
        ).join(", "));
        chart.querySelector(".donut-label strong").textContent = state.sampleProfile ? "R$ 38,4k" : compactMoney(state.invested);
        chart.querySelector(".donut-label span").textContent = state.sampleProfile ? "investidos" : "aportes líquidos";
        const svg = chart.querySelector(".donut-chart");
        if (svg) {
          const svgNamespace = "http://www.w3.org/2000/svg";
          const outerRadius = 46;
          const innerRadius = 28;
          const point = (radius, angle) => {
            const radians = (angle - 90) * Math.PI / 180;
            return [50 + radius * Math.cos(radians), 50 + radius * Math.sin(radians)];
          };
          svg.replaceChildren();
          segments.forEach((segment) => {
            const startAngle = segment.start / 100 * 360;
            const endAngle = segment.end / 100 * 360;
            const largeArc = endAngle - startAngle > 180 ? 1 : 0;
            const [outerStartX, outerStartY] = point(outerRadius, startAngle);
            const [outerEndX, outerEndY] = point(outerRadius, endAngle);
            const [innerEndX, innerEndY] = point(innerRadius, endAngle);
            const [innerStartX, innerStartY] = point(innerRadius, startAngle);
            const path = document.createElementNS(svgNamespace, "path");
            path.classList.add("allocation-segment");
            path.setAttribute("d", "M " + outerStartX + " " + outerStartY +
              " A " + outerRadius + " " + outerRadius + " 0 " + largeArc + " 1 " + outerEndX + " " + outerEndY +
              " L " + innerEndX + " " + innerEndY +
              " A " + innerRadius + " " + innerRadius + " 0 " + largeArc + " 0 " + innerStartX + " " + innerStartY + " Z");
            path.setAttribute("fill", segment.color);
            path.setAttribute("tabindex", "0");
            path.setAttribute("aria-label", segment.category + ": " + Math.round(segment.percentage) + "%");
            svg.appendChild(path);
          });
        }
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

      function getRegisteredAssets(excludedTransactionId) {
        const assets = new Map();
        state.transactions.forEach((item) => {
          if (item.type !== "contribution" && item.type !== "withdrawal") return;
          if (String(item.id) === String(excludedTransactionId)) return;
          const name = String(item.description || "").trim();
          const category = String(item.category || "").trim() || "Outros investimentos";
          const amount = Math.abs(Number(item.amount) || 0);
          if (!name || amount <= 0) return;
          const key = getAssetKey(name, category);
          const asset = assets.get(key) || { name, category, contributed: 0, withdrawn: 0, amount: 0 };
          if (item.type === "contribution") {
            asset.contributed += amount;
            asset.amount += amount;
          } else {
            asset.withdrawn += amount;
            asset.amount -= amount;
          }
          assets.set(key, asset);
        });
        return Array.from(assets.values())
          .filter((asset) => asset.amount > 0)
          .sort((left, right) => right.amount - left.amount);
      }

      function renderRegisteredAssets() {
        const assets = getRegisteredAssets();
        const target = document.getElementById("registered-assets-body");
        target.replaceChildren();
        assets.forEach((asset) => {
          const row = document.createElement("tr");
          const name = document.createElement("td");
          name.textContent = asset.name;
          const category = document.createElement("td");
          category.textContent = asset.category;
          const contributed = document.createElement("td");
          contributed.className = "amount";
          contributed.textContent = money(asset.contributed);
          const withdrawn = document.createElement("td");
          withdrawn.className = "amount";
          withdrawn.textContent = money(asset.withdrawn);
          const balance = document.createElement("td");
          balance.className = "amount";
          balance.textContent = money(asset.amount);
          row.append(name, category, contributed, withdrawn, balance);
          target.appendChild(row);
        });
        document.getElementById("registered-assets-panel").hidden = state.sampleProfile || assets.length === 0;
        document.getElementById("empty-assets-panel").hidden = state.sampleProfile || assets.length > 0;
        return assets;
      }

      function renderStats() {
        const invoiceBalance = getInvoiceBalance();
        state.invoiceBalance = invoiceBalance;
        document.getElementById("balance-value").textContent = money(state.balance);
        document.getElementById("invested-value").textContent = money(state.invested);
        document.getElementById("investment-return-foot").textContent =
          "Aportes menos retiradas; valor de mercado não acompanhado.";
        document.getElementById("invoice-value").textContent = money(invoiceBalance);
        document.getElementById("invoice-summary-foot").textContent = invoiceBalance > 0
          ? "Total em aberto nos cartões."
          : "Nenhuma fatura em aberto.";
        document.getElementById("networth-value").textContent = money(state.balance + state.invested - invoiceBalance);
        document.getElementById("portfolio-total").textContent = money(state.invested);
        const registeredAssets = renderRegisteredAssets();
        document.getElementById("portfolio-asset-count").textContent = state.sampleProfile
          ? "Em 12 ativos"
          : registeredAssets.length > 0
            ? registeredAssets.length + (registeredAssets.length === 1 ? " ativo cadastrado." : " ativos cadastrados.")
            : state.invested > 0 ? "Aportes registrados; ativos individuais não informados." : "Nenhum aporte registrado.";
        document.getElementById("monthly-flow-summary").textContent = "Posição atual consolidada";
        const hasInvestmentData = state.sampleProfile || getRegisteredAssets().length > 0;
        document.getElementById("sample-allocation-panel").hidden = !hasInvestmentData;
        document.getElementById("empty-allocation-panel").hidden = hasInvestmentData;
        document.getElementById("empty-allocation-note").textContent = hasInvestmentData
          ? "A alocação considera os aportes registrados por classe de ativo."
          : "Ainda não há investimentos neste perfil.";
        renderAllocationChart();
        renderAllocationChart("portfolio-allocation-donut", "portfolio-allocation-list", "empty-portfolio-allocation-chart-note");
        document.getElementById("sample-assets-panel").hidden = !state.sampleProfile;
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
        const monthlyExpenseLimit = Number(state.monthlyExpenseLimit) || 0;
        const monthlyExpenses = totalForMonth("expense", month);
        if (monthlyExpenseLimit > 0 && monthlyExpenses > monthlyExpenseLimit) {
          notifications.push({
            severity: "warning",
            title: "Limite mensal de gastos ultrapassado",
            detail: "As despesas deste mês excederam o limite geral em " +
              money(monthlyExpenses - monthlyExpenseLimit) + ".",
            view: "tags",
            tagType: "expense",
            action: "Ver gastos por categoria"
          });
        }
        state.tagBudgets.filter((budget) => budget.type === "expense").forEach((budget) => {
          const spent = tagAmountForMonth(budget.tag, "expense", month);
          if (spent > Number(budget.monthlyLimit)) {
            notifications.push({
              severity: "warning",
              title: "Limite por tag ultrapassado",
              detail: budget.tag + ": excedido em " + money(spent - Number(budget.monthlyLimit)) + " neste mês.",
              view: "tags",
              tagType: "expense",
              action: "Ver limites por tags"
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
          escapeHtml(item.view) + '" data-dialog-tag-type="' + escapeHtml(item.tagType || "") + '">' +
          escapeHtml(item.action) + '</button></article>'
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

      function tagAmountForMonth(tag, type, month) {
        return state.transactions.reduce((total, transaction) =>
          total + (transaction.type === type &&
            String(transaction.date).slice(0, 7) === month &&
            transactionTags(transaction).includes(tag)
            ? Math.abs(Number(transaction.amount) || 0)
            : 0), 0);
      }

      function totalForMonth(type, month) {
        return state.transactions.reduce((total, transaction) =>
          total + (transaction.type === type && String(transaction.date).slice(0, 7) === month
            ? Math.abs(Number(transaction.amount) || 0)
            : 0), 0);
      }

      function adjacentMonth(month, offset) {
        const parts = month.split("-").map(Number);
        const date = new Date(parts[0], parts[1] - 1 + offset, 1);
        return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
      }

      function tagAmountsForMonth(type, month) {
        const amounts = new Map();
        state.transactions.filter((transaction) =>
          transaction.type === type && String(transaction.date).slice(0, 7) === month
        ).forEach((transaction) => {
          const tags = transactionTags(transaction);
          if (!tags.length) {
            amounts.set("Sem tag", (amounts.get("Sem tag") || 0) + Math.abs(Number(transaction.amount) || 0));
            return;
          }
          Array.from(new Set(tags)).forEach((tag) => {
            amounts.set(tag, (amounts.get(tag) || 0) + Math.abs(Number(transaction.amount) || 0));
          });
        });
        state.tagBudgets.filter((budget) => budget.type === type && !amounts.has(budget.tag))
          .forEach((budget) => amounts.set(budget.tag, 0));
        return amounts;
      }

      function renderTagFlowChart(type, month) {
        const target = document.getElementById("tag-flow-chart");
        const selected = month.split("-").map(Number);
        const daysInMonth = new Date(selected[0], selected[1], 0).getDate();
        const currentDayLimit = month === currentMonthKey() ? new Date().getDate() : daysInMonth;
        const dayLimit = Math.max(1, Math.min(daysInMonth, currentDayLimit));
        const previousMonth = adjacentMonth(month, -1);
        const previousParts = previousMonth.split("-").map(Number);
        const previousDays = Math.min(dayLimit, new Date(previousParts[0], previousParts[1], 0).getDate());
        const dailyTotals = (monthKey, days) => {
          const values = Array(days).fill(0);
          state.transactions.forEach((transaction) => {
            if (transaction.type !== type || String(transaction.date).slice(0, 7) !== monthKey) return;
            const day = Number(String(transaction.date).slice(8, 10));
            if (day >= 1 && day <= days) values[day - 1] += Math.abs(Number(transaction.amount) || 0);
          });
          return values.reduce((cumulative, value, index) => {
            cumulative.push(value + (index ? cumulative[index - 1] : 0));
            return cumulative;
          }, []);
        };
        const currentValues = dailyTotals(month, dayLimit);
        const previousValues = dailyTotals(previousMonth, previousDays);
        const maximum = Math.max(0, ...currentValues, ...previousValues);
        if (!maximum) {
          target.innerHTML = '<div class="empty-note">Ainda não há ' + (type === "expense" ? "gastos" : "receitas") +
            ' neste mês ou no mês anterior para comparar.</div>';
          return;
        }
        const chartWidth = Math.max(330, Math.round(target.clientWidth || window.innerWidth));
        const chartHeight = Math.max(220, Math.min(320, Math.round(chartWidth * 0.24)));
        const left = 54;
        const right = chartWidth - 36;
        const top = 18;
        const bottom = chartHeight - 42;
        const xForDay = (day) => left + (dayLimit <= 1 ? 0 : (day - 1) / (dayLimit - 1) * (right - left));
        const yForAmount = (amount) => bottom - amount / maximum * (bottom - top);
        const pointString = (values) => values.map((value, index) =>
          xForDay(index + 1).toFixed(1) + "," + yForAmount(value).toFixed(1)).join(" ");
        const marks = Array.from(new Set([1, Math.max(1, Math.round(dayLimit / 3)), Math.max(1, Math.round(dayLimit * 2 / 3)), dayLimit]));
        let svg = '<svg viewBox="0 0 ' + chartWidth + " " + chartHeight + '" role="img" aria-label="Acumulado diário de ' +
          (type === "expense" ? "gastos" : "receitas") + ' em ' + escapeHtml(monthLabel(month)) +
          ' comparado com ' + escapeHtml(monthLabel(previousMonth)) + '">';
        [0, 0.5, 1].forEach((ratio) => {
          const y = bottom - ratio * (bottom - top);
          svg += '<line class="tag-chart-gridline" x1="' + left + '" y1="' + y + '" x2="' + right + '" y2="' + y +
            '"></line><text class="tag-chart-axis-label" x="46" y="' + (y + 4) + '" text-anchor="end">' +
            escapeHtml(compactMoney(maximum * ratio)) + '</text>';
        });
        svg += '<polyline class="tag-chart-previous" points="' + pointString(previousValues) +
          '"></polyline><polyline class="tag-chart-current" points="' + pointString(currentValues) + '"></polyline>';
        marks.forEach((day) => {
          svg += '<text class="tag-chart-axis-label" x="' + xForDay(day) + '" y="' + (chartHeight - 16) + '" text-anchor="middle">' + day + '</text>';
        });
        svg += '</svg><div class="tag-chart-legend"><span class="tag-chart-legend-current">' +
          escapeHtml(monthLabel(month)) + '</span><span class="tag-chart-legend-previous">' +
          escapeHtml(monthLabel(previousMonth)) + '</span><small>Acumulado diário; a comparação usa o mesmo número de dias.</small></div>';
        target.innerHTML = svg;
      }

      function renderTagBudgetDashboard() {
        const monthSelect = document.getElementById("tag-budget-month");
        const months = availableMonthKeys();
        if (!months.includes(selectedTagBudgetMonth)) selectedTagBudgetMonth = currentMonthKey();
        monthSelect.innerHTML = months.map((month) =>
          '<option value="' + escapeHtml(month) + '">' + escapeHtml(monthLabel(month)) + '</option>'
        ).join("");
        monthSelect.value = selectedTagBudgetMonth;
        const month = selectedTagBudgetMonth;
        const type = activeTagBudgetType;
        const isExpense = type === "expense";
        const typeLabel = isExpense ? "gastos" : "receitas";
        const total = totalForMonth(type, month);
        const amounts = tagAmountsForMonth(type, month);
        const ranked = Array.from(amounts.entries()).sort((left, right) => right[1] - left[1]);
        const leader = ranked.find((entry) => entry[0] !== "Sem tag" && entry[1] > 0);
        const taggedTransactions = state.transactions.filter((transaction) =>
          transaction.type === type && String(transaction.date).slice(0, 7) === month &&
          transactionTags(transaction).length > 0).length;
        document.getElementById("tag-budget-title").textContent = isExpense ? "Gastos por tags" : "Receitas por tags";
        document.getElementById("tag-budget-description").textContent = isExpense
          ? "Compare os gastos do mês com o limite geral e os limites de cada tag."
          : "Veja as receitas agrupadas por tag e acompanhe metas mensais.";
        document.getElementById("tag-ranking-title").textContent = isExpense ? "Gastos por tag" : "Receitas por tag";
        document.getElementById("tag-budget-note").textContent =
          "Uma movimentação com várias tags aparece em cada tag; por isso, a soma do ranking pode superar o total geral. O total geral considera cada " +
          (isExpense ? "despesa" : "receita") + " uma única vez.";
        document.getElementById("tag-flow-title").textContent = isExpense ? "Fluxo diário de gastos" : "Fluxo diário de receitas";
        document.getElementById("tag-flow-caption").textContent =
          "Acumulado diário em " + monthLabel(month) + " comparado com " + monthLabel(adjacentMonth(month, -1)) + ".";
        document.getElementById("set-monthly-expense-limit").hidden = !isExpense;
        document.getElementById("set-monthly-expense-limit").textContent =
          Number(state.monthlyExpenseLimit) > 0 ? "Editar limite mensal" : "＋ Limite geral";
        document.getElementById("new-tag-budget").textContent = isExpense ? "＋ Limite por tag" : "＋ Meta por tag";
        document.getElementById("new-tag-budget").setAttribute("aria-label",
          isExpense ? "Criar limite de gastos por tag" : "Criar meta de receitas por tag");
        document.querySelectorAll(".tag-budget-switch [data-tag-budget-type]").forEach((button) => {
          const selected = button.dataset.tagBudgetType === type;
          button.classList.toggle("selected", selected);
          button.setAttribute("aria-selected", String(selected));
        });
        const newEntryButton = document.getElementById("new-tag-entry");
        newEntryButton.textContent = isExpense ? "＋ Nova despesa" : "＋ Nova receita";
        newEntryButton.setAttribute("aria-label", isExpense ? "Registrar nova despesa" : "Registrar nova receita");
        document.getElementById("tag-budget-summary").innerHTML =
          '<article class="tag-summary-card"><span>' + (isExpense ? "Gastos no mês" : "Receitas no mês") +
          '</span><strong>' + money(total) + '</strong><small>Total geral, sem duplicar lançamentos com várias tags</small></article>' +
          '<article class="tag-summary-card"><span>Lançamentos com tags</span><strong>' + taggedTransactions +
          '</strong><small>Movimentações classificadas por pelo menos uma tag</small></article>' +
          '<article class="tag-summary-card"><span>Tag em destaque</span><strong>' +
          (leader ? escapeHtml(leader[0]) : "—") + '</strong><small>' +
          (leader ? money(leader[1]) + " no mês" : "Ainda sem movimentações com tags") + '</small></article>';

        const limitContainer = document.getElementById("monthly-expense-limit-card");
        limitContainer.hidden = !isExpense;
        const overallLimit = Number(state.monthlyExpenseLimit) || 0;
        if (isExpense && overallLimit > 0) {
          const percent = total / overallLimit * 100;
          const exceeded = total > overallLimit;
          limitContainer.innerHTML =
            '<div class="monthly-limit-card' + (exceeded ? ' over-budget' : '') + '"><div><span>Limite geral de gastos em ' +
            escapeHtml(monthLabel(month)) + '</span><strong>' + money(total) + ' <small>de ' + money(overallLimit) +
            '</small></strong><small>' + Math.round(percent) + '% usado · ' +
            (exceeded ? "excedido em " + money(total - overallLimit) : "restam " + money(overallLimit - total)) +
            '</small></div><div class="monthly-limit-progress"><i style="width:' + Math.min(100, Math.max(0, percent)) +
            '%"></i></div></div>';
        } else {
          limitContainer.innerHTML = isExpense
            ? '<div class="monthly-limit-card no-limit"><strong>Nenhum limite geral definido</strong><small>Defina um valor para acompanhar o total das despesas do mês.</small></div>'
            : "";
        }
        renderCategoryBreakdown(type, month);
        renderTagFlowChart(type, month);

        const tagList = document.getElementById("tag-budget-list");
        if (!ranked.length) {
          tagList.innerHTML = '<div class="empty-note">Ainda não há ' + typeLabel +
            ' com tags neste mês. Adicione tags aos lançamentos ou crie um limite/meta para começar.</div>';
          return;
        }
        tagList.innerHTML = ranked.map(([tag, value]) => {
          const record = state.tagBudgets.find((budget) => budget.type === type && budget.tag === tag);
          const targetAmount = record ? Number(record.monthlyLimit) : 0;
          const progressPercent = targetAmount > 0 ? Math.round(value / targetAmount * 100) : 0;
          const exceeded = isExpense && targetAmount > 0 && value > targetAmount;
          const achieved = !isExpense && targetAmount > 0 && value >= targetAmount;
          const details = targetAmount <= 0
            ? isExpense ? "Sem limite definido" : "Sem meta definida"
            : isExpense
              ? exceeded ? "Excedido em " + money(value - targetAmount) : "Restam " + money(targetAmount - value)
              : achieved ? "Meta atingida" : "Faltam " + money(targetAmount - value);
          let actions = "";
          if (record) {
            actions = '<button type="button" class="secondary-button" data-tag-budget-action="edit" data-tag-budget-id="' +
              escapeHtml(String(record.id)) + '">Editar</button><button type="button" class="secondary-button" data-tag-budget-action="delete" data-tag-budget-id="' +
              escapeHtml(String(record.id)) + '">Remover</button>';
          } else if (tag !== "Sem tag" && state.tags.includes(tag)) {
            actions = '<button type="button" class="secondary-button" data-tag-budget-action="create" data-tag-budget-tag="' +
              escapeHtml(tag) + '" data-tag-budget-create-type="' + type + '">' +
              (isExpense ? "Definir limite" : "Definir meta") + '</button>';
          }
          return '<article class="tag-budget-card"><div class="tag-budget-card-head"><strong>' + escapeHtml(tag) +
            '</strong><span>' + money(value) + '</span></div>' +
            (targetAmount > 0
              ? '<small>' + Math.round(progressPercent) + '% de ' + money(targetAmount) + ' · ' + details +
                '</small><div class="progress' + (exceeded ? ' over-budget' : achieved ? ' achieved-budget' : '') +
                '"><i style="width:' + Math.min(100, Math.max(0, progressPercent)) + '%"></i></div>'
              : '<small>' + details + '</small>') +
            (actions ? '<div class="budget-actions">' + actions + '</div>' : '') + '</article>';
        }).join("");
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
            '<button type="button" class="secondary-button" data-planning-action="increase-budget" data-planning-id="' + id +
            '" aria-label="Aumentar limite do orçamento de ' + escapeHtml(budget.category) + '">Aumentar limite</button>' +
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
            '<button type="button" class="secondary-button" data-planning-action="add-goal" data-planning-id="' + id +
            '" aria-label="Adicionar dinheiro à meta ' + escapeHtml(goal.name) + '">Adicionar dinheiro</button>' +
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
        renderClassificationManager();
        renderStats();
        renderNotifications();
        renderAccounts();
        renderCreditCards();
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
        const trackedCards = state.cards.filter((card) => card.mode === "tracked");
        const cardSelect = document.getElementById("entry-card");
        const selectedCard = cardSelect.value;
        cardSelect.innerHTML = trackedCards.map((card) =>
          '<option value="' + escapeHtml(String(card.id)) + '">' + escapeHtml(card.name) + '</option>'
        ).join("");
        if (trackedCards.some((card) => String(card.id) === selectedCard)) cardSelect.value = selectedCard;
        const cardPaymentOption = document.querySelector('#entry-expense-source option[value="card"]');
        cardPaymentOption.disabled = trackedCards.length === 0;
        if (!trackedCards.length) document.getElementById("entry-expense-source").value = "account";
        updateExpensePaymentFields();
        const paymentAccountSelect = document.getElementById("card-payment-account");
        const selectedPaymentAccount = paymentAccountSelect.value;
        paymentAccountSelect.innerHTML = state.accounts.map((account) =>
          '<option value="' + escapeHtml(account.name) + '">' + escapeHtml(account.name) + '</option>'
        ).join("");
        if (state.accounts.some((account) => account.name === selectedPaymentAccount)) {
          paymentAccountSelect.value = selectedPaymentAccount;
        }
      }

      function renderCreditCards() {
        const target = document.getElementById("card-list");
        const cards = state.cards.map((card) => {
          const outstanding = getCardInvoiceMonths(card).reduce((total, month) =>
            total + getCardInvoiceData(card, month).outstanding, 0);
          const limit = Number(card.limit) || 0;
          const usedPercent = limit > 0 ? Math.min(100, outstanding / limit * 100) : 0;
          const modeLabel = card.mode === "tracked" ? "Controle completo" : "Fatura manual";
          const invoiceButton = '<button type="button" class="secondary-button" data-card-action="invoice" data-card-id="' +
            escapeHtml(String(card.id)) + '">Ver faturas</button>';
          const purchaseButton = card.mode === "tracked"
            ? '<button type="button" class="secondary-button" data-card-action="purchase" data-card-id="' +
              escapeHtml(String(card.id)) + '">Registrar compra</button>'
            : "";
          const manualButton = card.mode === "manual"
            ? '<button type="button" class="secondary-button" data-card-action="manual-invoice" data-card-id="' +
              escapeHtml(String(card.id)) + '">Informar fatura</button>'
            : "";
          return '<article class="mini-card account-card credit-card"><span>Cartão · ' + escapeHtml(card.name) +
            '</span><strong>' + money(outstanding) + '</strong><small>Em aberto · ' + modeLabel +
            '</small><small> · Fecha dia ' + Number(card.closingDay) + ' · Vence dia ' + Number(card.dueDay) +
            ' · Limite ' + money(limit) + '</small><div class="progress"><i style="width:' + usedPercent +
            '%;background:#d29d4c"></i></div><div class="account-card-actions">' + invoiceButton + purchaseButton + manualButton +
            '<button type="button" class="secondary-button" data-card-action="edit" data-card-id="' + escapeHtml(String(card.id)) +
            '">Editar</button><button type="button" class="secondary-button" data-card-action="delete" data-card-id="' +
            escapeHtml(String(card.id)) + '">Excluir</button></div></article>';
        }).join("");
        target.innerHTML = cards || '<div class="empty-note">Nenhum cartão cadastrado. Adicione um cartão e escolha como acompanhar as faturas.</div>';
      }

      function openCreditCardModal(cardId) {
        editingCardId = cardId ? String(cardId) : null;
        const card = editingCardId ? getCardById(editingCardId) : null;
        if (editingCardId && !card) {
          showToast("Não foi possível localizar esse cartão.");
          return;
        }
        const hasActivity = Boolean(card && (
          state.cardInvoices.some((invoice) => String(invoice.cardId) === String(card.id)) ||
          state.transactions.some((item) => String(item.cardId) === String(card.id))
        ));
        document.getElementById("credit-card-modal-title").textContent = card ? "Editar cartão" : "Adicionar cartão";
        document.getElementById("credit-card-modal-subtitle").textContent = card
          ? "Atualize os dados do cartão."
          : "Cadastre os dados do cartão e escolha como acompanhar a fatura.";
        document.getElementById("credit-card-name").value = card ? card.name : "";
        setMoneyInput("credit-card-limit", card ? card.limit : "");
        document.getElementById("credit-card-closing-day").value = card ? card.closingDay : "1";
        document.getElementById("credit-card-due-day").value = card ? card.dueDay : "10";
        const modeSelect = document.getElementById("credit-card-mode");
        modeSelect.value = card ? card.mode : "tracked";
        modeSelect.disabled = hasActivity;
        document.getElementById("save-credit-card").textContent = card ? "Salvar alterações" : "Adicionar cartão";
        document.getElementById("credit-card-modal-backdrop").classList.add("open");
        document.getElementById("credit-card-name").focus();
      }

      function closeCreditCardModal() {
        document.getElementById("credit-card-modal-backdrop").classList.remove("open");
        document.getElementById("credit-card-form").reset();
        document.getElementById("credit-card-mode").disabled = false;
        editingCardId = null;
      }

      async function saveCreditCard(event) {
        event.preventDefault();
        const name = document.getElementById("credit-card-name").value.trim();
        const limit = readMoneyInput("credit-card-limit");
        const closingDay = Number(document.getElementById("credit-card-closing-day").value);
        const dueDay = Number(document.getElementById("credit-card-due-day").value);
        const mode = document.getElementById("credit-card-mode").value;
        if (!name || name.length > 60 || !Number.isFinite(limit) || limit <= 0 ||
            !Number.isInteger(closingDay) || closingDay < 1 || closingDay > 31 ||
            !Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31 ||
            !["tracked", "manual"].includes(mode)) {
          showToast("Confira o nome, limite e dias de fechamento e vencimento.");
          return;
        }
        if (state.cards.some((card) => card.name.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR") &&
            String(card.id) !== String(editingCardId))) {
          showToast("Já existe um cartão com esse nome.");
          return;
        }
        const previous = cloneFinance();
        const card = editingCardId ? getCardById(editingCardId) : null;
        if (card) {
          const previousName = card.name;
          Object.assign(card, { name, limit, closingDay, dueDay, mode });
          if (previousName !== name) {
            state.transactions.filter((transaction) => String(transaction.cardId) === String(card.id))
              .forEach((transaction) => {
                if (transaction.type === "expense") transaction.account = "Cartão · " + name;
                if (transaction.type === "cardPayment" &&
                    transaction.description.startsWith("Pagamento da fatura · ")) {
                  transaction.description = "Pagamento da fatura · " + name;
                }
              });
          }
        } else {
          state.cards.push({ id: "card-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8), name, limit, closingDay, dueDay, mode });
        }
        if (!await saveState(previous, document.getElementById("save-credit-card"))) return;
        closeCreditCardModal();
        renderApplication();
        showToast(card ? "Cartão atualizado." : "Cartão adicionado.");
      }

      async function deleteCreditCard(cardId) {
        const card = getCardById(cardId);
        if (!card) {
          showToast("Não foi possível localizar esse cartão.");
          return;
        }
        const hasActivity = state.cardInvoices.some((invoice) => String(invoice.cardId) === String(card.id)) ||
          state.transactions.some((item) => String(item.cardId) === String(card.id));
        if (hasActivity) {
          showToast("Este cartão tem faturas ou movimentações vinculadas. Remova esses registros antes de excluí-lo.");
          return;
        }
        if (!await confirmAction("Excluir cartão", 'Excluir o cartão "' + card.name + '"?', "Excluir cartão")) return;
        const previous = cloneFinance();
        state.cards = state.cards.filter((item) => String(item.id) !== String(card.id));
        if (!await saveState(previous)) return;
        renderApplication();
        showToast("Cartão excluído.");
      }

      function openManualInvoiceModal(cardId) {
        const card = getCardById(cardId);
        if (!card || card.mode !== "manual") {
          showToast("Este cartão não está configurado para faturas manuais.");
          return;
        }
        manualInvoiceCardId = String(card.id);
        const monthInput = document.getElementById("manual-invoice-month");
        monthInput.value = currentMonthKey();
        updateManualInvoiceAmount();
        document.getElementById("manual-invoice-modal-backdrop").classList.add("open");
        monthInput.focus();
      }

      function updateManualInvoiceAmount() {
        const invoice = state.cardInvoices.find((item) =>
          String(item.cardId) === String(manualInvoiceCardId) &&
          item.month === document.getElementById("manual-invoice-month").value);
        setMoneyInput("manual-invoice-amount", invoice ? invoice.amount : "");
      }

      function closeManualInvoiceModal() {
        document.getElementById("manual-invoice-modal-backdrop").classList.remove("open");
        document.getElementById("manual-invoice-form").reset();
        manualInvoiceCardId = null;
      }

      function renderCardInvoice() {
        const card = getCardById(activeInvoiceCardId);
        if (!card) return;
        const month = document.getElementById("card-invoice-month").value;
        const summary = month ? getCardInvoiceData(card, month) : { total: 0, paid: 0, outstanding: 0, rows: [] };
        document.getElementById("card-invoice-modal-title").textContent = "Fatura · " + card.name;
        document.getElementById("card-invoice-modal-subtitle").textContent =
          (card.mode === "tracked" ? "Compras registradas no aplicativo" : "Total informado manualmente") +
          " · fechamento dia " + card.closingDay + " · vencimento dia " + card.dueDay;
        document.getElementById("card-invoice-total").textContent = money(summary.total);
        document.getElementById("card-invoice-paid").textContent = money(summary.paid);
        document.getElementById("card-invoice-outstanding").textContent = money(summary.outstanding);
        const items = document.getElementById("card-invoice-items");
        items.innerHTML = summary.rows.length
          ? '<table class="transactions-table"><thead><tr><th>Descrição</th><th>Data</th><th>Categoria</th><th style="text-align:right">Valor</th></tr></thead><tbody>' +
            summary.rows.map((row) => '<tr><td>' + escapeHtml(row.description) + '</td><td>' +
              displayDate(escapeHtml(row.date)) + '</td><td>' + escapeHtml(row.category) +
              '</td><td class="amount ' + (row.amount < 0 ? "positive" : "negative") + '">' +
              (row.amount < 0 ? "− " : "") + money(Math.abs(row.amount)) + '</td></tr>').join("") + '</tbody></table>'
          : '<div class="empty-note">Não há compras ou fatura informada para este mês.</div>';
        const payButton = document.getElementById("pay-card-invoice");
        payButton.hidden = summary.outstanding <= 0;
        payButton.disabled = state.accounts.length === 0;
        payButton.title = state.accounts.length ? "" : "Adicione uma conta para registrar o pagamento.";
      }

      function openCardInvoice(cardId) {
        const card = getCardById(cardId);
        if (!card) {
          showToast("Não foi possível localizar esse cartão.");
          return;
        }
        activeInvoiceCardId = String(card.id);
        const months = getCardInvoiceMonths(card);
        document.getElementById("card-invoice-month").value = months[0] || currentMonthKey();
        document.getElementById("card-invoice-modal-backdrop").classList.add("open");
        renderCardInvoice();
      }

      function openCardPurchaseModal(cardId) {
        const card = getCardById(cardId);
        if (!card || card.mode !== "tracked") {
          showToast("Este cartão não está configurado para registrar compras.");
          return;
        }
        document.getElementById("entry-expense-source").value = "card";
        openModal("expense");
        document.getElementById("entry-expense-source").value = "card";
        document.getElementById("entry-card").value = String(card.id);
        updateExpensePaymentFields();
        document.getElementById("entry-description").focus();
      }

      function closeCardInvoice() {
        document.getElementById("card-invoice-modal-backdrop").classList.remove("open");
        activeInvoiceCardId = null;
      }

      function openCardPaymentModal() {
        const card = getCardById(activeInvoiceCardId);
        const month = document.getElementById("card-invoice-month").value;
        if (!card || !month || !state.accounts.length) {
          showToast("Cadastre uma conta para registrar o pagamento da fatura.");
          return;
        }
        const outstanding = getCardInvoiceData(card, month).outstanding;
        if (outstanding <= 0) {
          showToast("Esta fatura não tem valor em aberto.");
          return;
        }
        activePaymentCardId = String(card.id);
        activePaymentMonth = month;
        document.getElementById("card-payment-modal-subtitle").textContent =
          "Fatura de " + monthLabel(month) + " do cartão " + card.name + ". O pagamento não será contado como nova despesa.";
        const amountInput = document.getElementById("card-payment-amount");
        setMoneyInput("card-payment-amount", outstanding);
        amountInput.max = outstanding.toFixed(2);
        document.getElementById("card-payment-date").value = localDateValue();
        document.getElementById("card-payment-modal-backdrop").classList.add("open");
        document.getElementById("card-payment-account").focus();
      }

      function closeCardPaymentModal() {
        document.getElementById("card-payment-modal-backdrop").classList.remove("open");
        document.getElementById("card-payment-form").reset();
        activePaymentCardId = null;
        activePaymentMonth = null;
      }

      async function saveManualInvoice(event) {
        event.preventDefault();
        const card = getCardById(manualInvoiceCardId);
        const month = document.getElementById("manual-invoice-month").value;
        const amount = readMoneyInput("manual-invoice-amount");
        if (!card || card.mode !== "manual" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
            !Number.isFinite(amount) || amount <= 0) {
          showToast("Informe um mês e um valor de fatura maior que zero.");
          return;
        }
        const alreadyPaid = state.transactions.reduce((total, transaction) =>
          total + (transaction.type === "cardPayment" &&
            String(transaction.cardId) === String(card.id) &&
            transaction.invoiceMonth === month ? Math.abs(Number(transaction.amount) || 0) : 0), 0);
        if (amount + 0.005 < alreadyPaid) {
          showToast("O total da fatura não pode ficar abaixo do valor que já foi pago.");
          return;
        }
        const previous = cloneFinance();
        const invoice = state.cardInvoices.find((item) =>
          String(item.cardId) === String(card.id) && item.month === month);
        if (invoice) {
          invoice.amount = amount;
        } else {
          state.cardInvoices.push({
            id: "invoice-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
            cardId: String(card.id),
            month,
            amount
          });
        }
        if (!await saveState(previous, document.querySelector("#manual-invoice-form button[type='submit']"))) return;
        closeManualInvoiceModal();
        renderApplication();
        showToast("Fatura salva. Se já havia uma para esse mês, o valor foi atualizado.");
      }

      async function saveCardPayment(event) {
        event.preventDefault();
        const card = getCardById(activePaymentCardId);
        const accountName = document.getElementById("card-payment-account").value;
        const account = state.accounts.find((item) => item.name === accountName);
        const amount = readMoneyInput("card-payment-amount");
        const date = document.getElementById("card-payment-date").value;
        const invoice = card && getCardInvoiceData(card, activePaymentMonth);
        if (!card || !account || !invoice || !Number.isFinite(amount) || amount <= 0 ||
            amount > invoice.outstanding + 0.005 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          showToast("Confira a conta, a data e o valor; o pagamento não pode exceder o saldo em aberto.");
          return;
        }
        const previous = cloneFinance();
        const payment = {
          id: "payment-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
          description: "Pagamento da fatura · " + card.name,
          category: "Pagamento de fatura",
          account: account.name,
          date,
          amount: -amount,
          type: "cardPayment",
          tags: [],
          counterparty: "",
          paymentMethod: "Transferência",
          cardId: String(card.id),
          invoiceMonth: activePaymentMonth
        };
        state.transactions.push(payment);
        adjustTransactionEffects(payment, 1);
        if (!await saveState(previous, document.getElementById("submit-card-payment"))) return;
        closeCardPaymentModal();
        renderApplication();
        renderCardInvoice();
        showToast("Pagamento registrado e debitado da conta.");
      }

      function showView(name) {
        document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === "view-" + name));
        document.querySelectorAll("[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === name));
        if (name === "tags") renderTagBudgetDashboard();
        const labels = {
          overview: ["Visão geral", "Resumo"],
          transactions: ["Dia a dia", "Extrato"],
          accounts: ["Dia a dia", "Contas e cartões"],
          budget: ["Dia a dia", "Orçamento e metas"],
          tags: ["Dia a dia", "Controle por tags"],
          portfolio: ["Patrimônio", "Carteira de ativos"],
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

      function renderWithdrawalAssets() {
        const select = document.getElementById("withdrawal-asset");
        const assets = getRegisteredAssets(editingTransactionId);
        const currentTransaction = editingTransactionId && state.transactions.find((item) =>
          String(item.id) === editingTransactionId && item.type === "withdrawal");
        select.replaceChildren();
        assets.forEach((asset, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = asset.name + " · " + asset.category + " · " + money(asset.amount) + " disponíveis";
          select.appendChild(option);
          if (currentTransaction && currentTransaction.description.toLocaleLowerCase() === asset.name.toLocaleLowerCase() &&
              currentTransaction.category === asset.category) {
            select.value = String(index);
          }
        });
        if (!assets.length) {
          const option = document.createElement("option");
          option.value = "";
          option.textContent = "Nenhum ativo com saldo para retirada";
          select.appendChild(option);
        }
        return assets;
      }

      function openModal(type, accountName, transactionId) {
        const canUseCardWithoutAccount = type === "expense" && state.cards.some((card) => card.mode === "tracked");
        if (type !== "account" && !state.accounts.length && !canUseCardWithoutAccount) {
          showToast("Adicione uma conta a este perfil antes de lançar movimentações.");
          type = "account";
          accountName = null;
        }
        editingAccountName = type === "account" && accountName ? accountName : null;
        editingTransactionId = transactionId ? String(transactionId) : null;
        if (type === "withdrawal" && !getRegisteredAssets(editingTransactionId).length) {
          editingTransactionId = null;
          showToast("Não há saldo de aportes disponível para retirada.");
          return;
        }
        document.getElementById("modal-backdrop").classList.add("open");
        document.getElementById("entry-date").value = localDateValue();
        setType(type || "expense");
        if (editingAccountName) {
          const account = state.accounts.find((item) => item.name === editingAccountName);
          if (!account) {
            closeModal();
            showToast("Não foi possível localizar essa conta.");
            return;
          }
          document.getElementById("entry-description").value = account.name;
          setMoneyInput("entry-amount", account.balance);
        }
        document.getElementById(type === "withdrawal" ? "withdrawal-asset" : "entry-description").focus();
      }

      function closeModal() {
        document.getElementById("modal-backdrop").classList.remove("open");
        document.getElementById("entry-form").reset();
        editingAccountName = null;
        editingTransactionId = null;
        setType("expense");
      }

      function updateExpensePaymentFields() {
        const accountType = activeType === "account";
        const isCardPurchase = activeType === "expense" &&
          document.getElementById("entry-expense-source").value === "card";
        document.getElementById("expense-payment-source-field").hidden =
          activeType !== "expense" || !state.cards.some((card) => card.mode === "tracked");
        document.getElementById("entry-card-field").hidden = !isCardPurchase;
        document.getElementById("account-field").hidden = accountType || isCardPurchase;
        document.getElementById("entry-account").required = !accountType && !isCardPurchase && state.accounts.length > 0;
        document.getElementById("entry-card").required = isCardPurchase;
      }

      function setType(type) {
        activeType = type;
        document.querySelectorAll(".type-switch button").forEach((button) => button.classList.toggle("selected", button.dataset.type === type));
        document.querySelector(".type-switch").hidden = type === "account";
        const contribution = type === "contribution";
        const withdrawal = type === "withdrawal";
        const income = type === "income";
        const account = type === "account";
        document.getElementById("asset-field").hidden = !contribution;
        document.getElementById("withdrawal-asset-field").hidden = !withdrawal;
        document.getElementById("entry-description-field").hidden = withdrawal;
        document.getElementById("entry-description").required = !withdrawal;
        document.getElementById("withdrawal-asset").required = withdrawal;
        const withdrawalAssets = withdrawal ? renderWithdrawalAssets() : [];
        const amountInput = document.getElementById("entry-amount");
        if (withdrawal && withdrawalAssets.length) {
          amountInput.max = withdrawalAssets[Number(document.getElementById("withdrawal-asset").value)].amount;
        } else {
          amountInput.removeAttribute("max");
        }
        const categoryField = document.getElementById("category-field");
        categoryField.hidden = contribution || withdrawal || account;
        document.getElementById("entry-category").required = !contribution && !withdrawal && !account;
        document.getElementById("entry-asset").required = contribution;
        updateExpensePaymentFields();
        document.getElementById("date-field").hidden = account;
        document.getElementById("entry-date").required = !account;
        document.getElementById("entry-amount").min = account ? "0" : "0.01";
        document.querySelector('label[for="entry-description"]').textContent = account
          ? "Nome da conta *"
          : contribution ? "Ativo / investimento *" : withdrawal ? "Ativo para retirada *" : "Descrição *";
        document.getElementById("entry-description").placeholder = account
          ? "Ex.: Conta poupança"
          : contribution ? "Ex.: ITSA4 ou Tesouro IPCA+ 2029" : "Ex.: Supermercado";
        document.querySelector('label[for="entry-amount"]').textContent = account
          ? "Saldo atual (R$) *"
          : withdrawal ? "Valor da retirada (R$) *" : "Valor (R$) *";
        document.getElementById("modal-title").textContent = account
          ? editingAccountName ? "Editar conta" : "Adicionar conta"
          : editingTransactionId ? "Editar movimentação" : withdrawal ? "Registrar retirada" : contribution ? "Registrar aporte" : income ? "Registrar receita" : "Novo lançamento";
        document.getElementById("modal-subtitle").textContent = account
          ? editingAccountName ? "Atualize o nome ou o saldo desta conta." : "Informe o nome e o saldo atual da conta."
          : editingTransactionId
            ? "Atualize os dados da movimentação e salve as alterações."
          : withdrawal
            ? "O valor será transferido da carteira para a conta selecionada, limitado ao saldo aportado."
          : contribution
            ? "Transfira dinheiro para sua carteira sem classificá-lo como gasto de consumo."
            : "Registre uma movimentação sem sair da tela.";
        document.getElementById("submit-entry").textContent = account
          ? editingAccountName ? "Salvar alterações" : "Criar conta"
          : editingTransactionId ? "Salvar alterações" : withdrawal ? "Confirmar retirada" : contribution ? "Confirmar aporte" : "Salvar lançamento";
      }

      async function deleteAccount(name) {
        const account = state.accounts.find((item) => item.name === name);
        if (!account) {
          showToast("Não foi possível localizar essa conta.");
          return;
        }
        const relatedTransactions = state.transactions.filter((item) => getTransactionAccountName(item) === name);
        const confirmMessage = relatedTransactions.length
          ? 'Excluir a conta "' + name + '" e suas ' + relatedTransactions.length + ' movimentações? O saldo e os aportes e retiradas vinculados serão removidos.'
          : 'Excluir a conta "' + name + '"? O saldo será removido do total.';
        if (!await confirmAction("Excluir conta", confirmMessage, "Excluir conta")) return;
        const previous = cloneFinance();
        state.accounts = state.accounts.filter((item) => item.name !== name);
        state.transactions = state.transactions.filter((item) => getTransactionAccountName(item) !== name);
        state.balance -= account.balance;
        state.invested -= relatedTransactions.reduce((total, item) =>
          total + getInvestmentChange(item), 0);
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
        const isCardPurchase = transaction.type === "expense" && Boolean(transaction.cardId);
        if (isCardPurchase && (!getCardById(transaction.cardId) || getCardById(transaction.cardId).mode !== "tracked")) {
          showToast("O cartão vinculado não existe mais ou não permite controle de compras.");
          return;
        }
        if (!isCardPurchase && !state.accounts.some((item) => item.name === sourceAccount)) {
          showToast("A conta vinculada não existe mais. Exclua esta movimentação ou confira suas contas.");
          return;
        }
        document.getElementById("entry-expense-source").value = isCardPurchase ? "card" : "account";
        openModal(transaction.type, null, transaction.id);
        document.getElementById("entry-description").value = transaction.description;
        setMoneyInput("entry-amount", Math.abs(transaction.amount));
        document.getElementById("entry-date").value = transaction.date;
        if (isCardPurchase) {
          document.getElementById("entry-card").value = String(transaction.cardId);
          updateExpensePaymentFields();
        } else {
          document.getElementById("entry-account").value = sourceAccount;
        }
        if (transaction.type === "contribution") {
          document.getElementById("entry-asset").value = transaction.category;
        } else if (transaction.type !== "withdrawal") {
          document.getElementById("entry-category").value =
            transaction.category || transactionTags(transaction)[0] || "";
        }
        document.getElementById(transaction.type === "withdrawal" ? "withdrawal-asset" : "entry-description").focus();
      }

      async function deleteTransaction(transactionId) {
        const index = state.transactions.findIndex((item) => String(item.id) === String(transactionId));
        if (index < 0) {
          showToast("Não foi possível localizar essa movimentação.");
          return;
        }
        const transaction = state.transactions[index];
        if (transaction.type === "expense" && transaction.cardId &&
            !cardInvoiceCoversPayments(transaction, null)) {
          showToast("Esta compra tem pagamentos vinculados à fatura. Desfaça os pagamentos antes de excluí-la.");
          return;
        }
        if (transaction.type === "contribution" &&
            getAssetBalance(transaction.description, transaction.category, transaction.id) < -0.005) {
          showToast("Não é possível excluir este aporte: há retiradas vinculadas. Exclua ou ajuste essas retiradas primeiro.");
          return;
        }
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
        const isBudget = type === "budget" || type === "budget-add";
        const isBudgetIncrease = type === "budget-add";
        const isGoalContribution = type === "goal-add";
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
          ? isBudgetIncrease ? "Aumentar limite do orçamento" : budget ? "Editar orçamento" : "Novo orçamento"
          : isGoalContribution ? "Adicionar dinheiro à meta" : goal ? "Editar meta" : "Nova meta";
        document.getElementById("planning-modal-subtitle").textContent = isBudget
          ? isBudgetIncrease
            ? "O aumento será somado ao limite mensal de " + money(budget.monthlyLimit) + "; não altera o saldo da conta."
            : "Defina o limite mensal para esta categoria."
          : isGoalContribution
            ? "O valor será somado ao total guardado de " + money(goal.savedAmount) + "; não movimenta o saldo das contas."
            : "Informe o valor guardado, o objetivo e o prazo.";
        document.getElementById("save-planning").textContent = isBudgetIncrease || isGoalContribution
          ? "Adicionar valor" : isBudget ? "Salvar orçamento" : "Salvar meta";
        document.getElementById("budget-category-field").hidden = !isBudget || isBudgetIncrease;
        document.getElementById("budget-limit-field").hidden = !isBudget;
        document.getElementById("goal-name-field").hidden = isBudget || isGoalContribution;
        document.getElementById("goal-target-field").hidden = isBudget || isGoalContribution;
        document.getElementById("goal-saved-field").hidden = isBudget;
        document.getElementById("goal-deadline-field").hidden = isBudget || isGoalContribution;
        document.getElementById("budget-limit").required = isBudget;
        document.getElementById("goal-name").required = !isBudget && !isGoalContribution;
        document.getElementById("goal-target").required = !isBudget && !isGoalContribution;
        document.getElementById("goal-saved").required = !isBudget;
        document.getElementById("goal-saved").min = isGoalContribution ? "0.01" : "0";
        document.getElementById("goal-deadline").required = !isBudget && !isGoalContribution;
        document.querySelector('label[for="budget-limit"]').textContent = isBudgetIncrease
          ? "Valor a acrescentar (R$)"
          : "Limite mensal (R$)";
        document.querySelector('label[for="goal-saved"]').textContent = isGoalContribution
          ? "Valor a acrescentar (R$)"
          : "Valor já guardado (R$)";
        const budgetLimitHint = document.getElementById("budget-limit-hint");
        budgetLimitHint.hidden = !isBudgetIncrease;
        budgetLimitHint.textContent = isBudgetIncrease
          ? "Será somado ao limite atual de " + money(budget.monthlyLimit) + "."
          : "";
        const goalSavedHint = document.getElementById("goal-saved-hint");
        goalSavedHint.hidden = !isGoalContribution;
        goalSavedHint.textContent = isGoalContribution
          ? "Será somado ao valor atual de " + money(goal.savedAmount) + "."
          : "Atualize este valor ao editar a meta.";
        document.getElementById("budget-category").value = budget ? budget.category : "Alimentação";
        setMoneyInput("budget-limit", budget && !isBudgetIncrease ? budget.monthlyLimit : "");
        document.getElementById("goal-name").value = goal ? goal.name : "";
        setMoneyInput("goal-target", goal ? goal.targetAmount : "");
        setMoneyInput("goal-saved", goal && !isGoalContribution ? goal.savedAmount : "");
        const nextYear = new Date();
        nextYear.setFullYear(nextYear.getFullYear() + 1);
        document.getElementById("goal-deadline").value = goal ? goal.deadline : localDateValue(nextYear);
        document.getElementById("planning-modal-backdrop").classList.add("open");
        document.getElementById(isBudgetIncrease ? "budget-limit" : isGoalContribution ? "goal-saved" : isBudget ? "budget-category" : "goal-name").focus();
      }

      function closePlanningModal() {
        document.getElementById("planning-modal-backdrop").classList.remove("open");
        document.getElementById("planning-form").reset();
        planningType = null;
        editingBudgetId = null;
        editingGoalId = null;
      }

      function renderTagBudgetTagOptions(selectedTag) {
        const tagSelect = document.getElementById("tag-budget-tag");
        tagSelect.replaceChildren();
        state.tags.forEach((tag) => {
          const option = document.createElement("option");
          option.value = tag;
          option.textContent = tag;
          tagSelect.appendChild(option);
        });
        const addOption = document.createElement("option");
        addOption.value = "__add_tag__";
        addOption.textContent = "＋ Adicionar tag";
        tagSelect.appendChild(addOption);
        const selected = state.tags.includes(selectedTag) ? selectedTag : state.tags[0];
        tagSelect.value = selected || "";
        tagSelect.dataset.previousValue = tagSelect.value;
      }

      function openTagBudgetModal(type, recordId, tagName) {
        editingTagBudgetId = recordId ? String(recordId) : null;
        const record = editingTagBudgetId
          ? state.tagBudgets.find((budget) => String(budget.id) === editingTagBudgetId)
          : null;
        if (editingTagBudgetId && !record) {
          showToast("Não foi possível localizar este limite ou meta.");
          return;
        }
        if (!state.tags.length) {
          editingTagBudgetId = null;
          showToast("Crie uma tag antes de definir limites ou metas por tag.");
          openClassificationModal("tag-budget");
          return;
        }
        const budgetType = record ? record.type : type || activeTagBudgetType;
        const tagSelect = document.getElementById("tag-budget-tag");
        document.getElementById("tag-budget-kind").value = budgetType;
        renderTagBudgetTagOptions(record ? record.tag : state.tags.includes(tagName) ? tagName : state.tags[0]);
        setMoneyInput("tag-budget-amount", record ? record.monthlyLimit : "");
        updateTagBudgetModalType();
        document.getElementById("tag-budget-modal-backdrop").classList.add("open");
        document.getElementById("tag-budget-kind").focus();
      }

      function updateTagBudgetModalType() {
        const type = document.getElementById("tag-budget-kind").value;
        const isExpense = type === "expense";
        document.getElementById("tag-budget-modal-title").textContent = editingTagBudgetId
          ? isExpense ? "Editar limite por tag" : "Editar meta de receita por tag"
          : isExpense ? "Novo limite por tag" : "Nova meta de receita por tag";
        document.getElementById("tag-budget-modal-subtitle").textContent = isExpense
          ? "Defina quanto deseja gastar por mês com esta tag."
          : "Defina quanto deseja receber por mês com esta tag.";
        document.getElementById("tag-budget-amount-label").textContent = isExpense
          ? "Limite mensal (R$)"
          : "Meta mensal de receita (R$)";
        document.getElementById("save-tag-budget").textContent = editingTagBudgetId ? "Salvar alterações" : "Salvar";
      }

      function closeTagBudgetModal() {
        document.getElementById("tag-budget-modal-backdrop").classList.remove("open");
        document.getElementById("tag-budget-form").reset();
        editingTagBudgetId = null;
      }

      async function saveTagBudget(event) {
        event.preventDefault();
        const tag = document.getElementById("tag-budget-tag").value;
        const type = document.getElementById("tag-budget-kind").value;
        const monthlyLimit = readMoneyInput("tag-budget-amount");
        if (!state.tags.includes(tag) || !["expense", "income"].includes(type) ||
            !Number.isFinite(monthlyLimit) || monthlyLimit <= 0) {
          showToast("Selecione uma tag e informe um valor mensal maior que zero.");
          return;
        }
        const duplicate = state.tagBudgets.some((budget) =>
          budget.type === type && budget.tag.toLocaleLowerCase("pt-BR") === tag.toLocaleLowerCase("pt-BR") &&
          String(budget.id) !== String(editingTagBudgetId));
        if (duplicate) {
          showToast("Já existe um limite ou meta para esta tag e tipo.");
          return;
        }
        const previous = cloneFinance();
        const index = editingTagBudgetId
          ? state.tagBudgets.findIndex((budget) => String(budget.id) === editingTagBudgetId)
          : -1;
        if (editingTagBudgetId && index < 0) {
          showToast("Não foi possível localizar este limite ou meta.");
          return;
        }
        const record = {
          id: editingTagBudgetId || "tag-budget-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
          tag,
          type,
          monthlyLimit
        };
        if (index >= 0) state.tagBudgets[index] = record;
        else state.tagBudgets.push(record);
        if (!await saveState(previous)) return;
        closeTagBudgetModal();
        renderBudgetAndGoals();
        showToast(type === "expense" ? "Limite de gastos por tag salvo." : "Meta de receita por tag salva.");
      }

      async function deleteTagBudget(recordId) {
        const record = state.tagBudgets.find((budget) => String(budget.id) === String(recordId));
        if (!record) {
          showToast("Não foi possível localizar este limite ou meta.");
          return;
        }
        const label = record.type === "expense" ? "limite de gastos" : "meta de receitas";
        if (!await confirmAction("Remover planejamento por tag", 'Remover o ' + label + ' de "' + record.tag + '"?')) return;
        const previous = cloneFinance();
        state.tagBudgets = state.tagBudgets.filter((budget) => String(budget.id) !== String(recordId));
        if (!await saveState(previous)) return;
        renderBudgetAndGoals();
        showToast("Planejamento por tag removido.");
      }

      function openMonthlyExpenseLimitModal() {
        setMoneyInput("monthly-expense-limit", Number(state.monthlyExpenseLimit) || 0);
        document.getElementById("monthly-limit-modal-backdrop").classList.add("open");
        document.getElementById("monthly-expense-limit").focus();
      }

      function closeMonthlyExpenseLimitModal() {
        document.getElementById("monthly-limit-modal-backdrop").classList.remove("open");
        document.getElementById("monthly-limit-form").reset();
      }

      async function saveMonthlyExpenseLimit(event) {
        event.preventDefault();
        const amount = readMoneyInput("monthly-expense-limit");
        if (!Number.isFinite(amount) || amount < 0) {
          showToast("Informe um limite igual ou maior que zero.");
          return;
        }
        const previous = cloneFinance();
        state.monthlyExpenseLimit = amount;
        if (!await saveState(previous)) return;
        closeMonthlyExpenseLimitModal();
        renderBudgetAndGoals();
        showToast(amount > 0 ? "Limite mensal de gastos salvo." : "Limite mensal geral removido.");
      }

      async function savePlanning(event) {
        event.preventDefault();
        const savedType = planningType;
        const previous = cloneFinance();
        if (planningType === "budget" || planningType === "budget-add") {
          const isBudgetIncrease = planningType === "budget-add";
          const index = editingBudgetId
            ? state.budgets.findIndex((item) => String(item.id) === editingBudgetId)
            : -1;
          if (isBudgetIncrease && index < 0) {
            showToast("Não foi possível localizar este orçamento.");
            return;
          }
          const category = isBudgetIncrease
            ? state.budgets[index].category
            : document.getElementById("budget-category").value;
          const amount = readMoneyInput("budget-limit");
          const monthlyLimit = isBudgetIncrease
            ? Number(state.budgets[index].monthlyLimit) + amount
            : amount;
          const duplicate = !isBudgetIncrease && state.budgets.some((item) =>
            item.category.toLocaleLowerCase() === category.toLocaleLowerCase() &&
            String(item.id) !== String(editingBudgetId));
          if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(monthlyLimit)) {
            showToast(isBudgetIncrease ? "Informe um valor válido para aumentar o limite." : "Informe um limite mensal maior que zero.");
            return;
          }
          if (duplicate) {
            showToast("Já existe um orçamento para esta categoria.");
            return;
          }
          if (!isBudgetIncrease && editingBudgetId && index < 0) {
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
        } else if (planningType === "goal" || planningType === "goal-add") {
          const isGoalContribution = planningType === "goal-add";
          const index = editingGoalId
            ? state.goals.findIndex((item) => String(item.id) === editingGoalId)
            : -1;
          if (editingGoalId && index < 0) {
            showToast("Não foi possível localizar esta meta.");
            return;
          }
          let goal;
          if (isGoalContribution) {
            const amount = readMoneyInput("goal-saved");
            if (index < 0 || !Number.isFinite(amount) || amount <= 0) {
              showToast("Informe um valor maior que zero para adicionar à meta.");
              return;
            }
            const existingGoal = state.goals[index];
            goal = { ...existingGoal, savedAmount: Number(existingGoal.savedAmount) + amount };
            if (!Number.isFinite(goal.savedAmount)) {
              showToast("O novo valor guardado excede o limite permitido.");
              return;
            }
          } else {
            const name = document.getElementById("goal-name").value.trim();
            const targetAmount = readMoneyInput("goal-target");
            const savedAmount = readMoneyInput("goal-saved");
            const deadline = document.getElementById("goal-deadline").value;
            if (!name || name.length > 60 || !Number.isFinite(targetAmount) || targetAmount <= 0 ||
                !Number.isFinite(savedAmount) || savedAmount < 0 || !deadline) {
              showToast("Preencha os dados da meta com valores válidos.");
              return;
            }
            goal = {
              id: editingGoalId || "goal-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
              name,
              targetAmount,
              savedAmount,
              deadline
            };
          }
          if (index >= 0) state.goals[index] = goal;
          else state.goals.push(goal);
        } else {
          showToast("Tipo de planejamento inválido.");
          return;
        }
        if (!await saveState(previous)) return;
        closePlanningModal();
        renderBudgetAndGoals();
        showToast(savedType === "budget-add" ? "Limite do orçamento aumentado."
          : savedType === "goal-add" ? "Valor adicionado à meta."
            : savedType === "budget" ? "Orçamento salvo." : "Meta salva.");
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
        setPasswordChangeFormVisible(false);
        renderProfile();
        document.getElementById("profile-modal-backdrop").classList.add("open");
      }

      function setPasswordChangeFormVisible(isVisible) {
        const form = document.getElementById("change-password-form");
        const toggle = document.getElementById("toggle-password-change");
        const message = document.getElementById("change-password-message");
        form.hidden = !isVisible;
        toggle.setAttribute("aria-expanded", String(isVisible));
        toggle.textContent = isVisible ? "Fechar" : "Alterar senha";
        if (isVisible) {
          document.getElementById("current-password").focus();
          return;
        }
        form.reset();
        message.textContent = "";
        message.classList.remove("error");
        message.hidden = true;
      }

      function closeProfileModal() {
        setPasswordChangeFormVisible(false);
        document.getElementById("profile-modal-backdrop").classList.remove("open");
      }

      function openHelpModal() {
        document.getElementById("help-modal-backdrop").classList.add("open");
        document.getElementById("close-help-modal").focus();
      }

      function closeHelpModal() {
        document.getElementById("help-modal-backdrop").classList.remove("open");
      }

      function openNotificationsModal() {
        renderNotifications();
        document.getElementById("notifications-modal-backdrop").classList.add("open");
        document.getElementById("close-notifications-modal").focus();

        if (currentUser && currentUser.role === "admin") {
          void refreshAdminData()
            .then(() => renderNotifications())
            .catch((error) => {
              showToast("Não foi possível atualizar as notificações: " + error.message);
            });
        }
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
              tags: [category],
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
        const importedTags = uniqueNames(result.transactions.map((transaction) => transaction.category));
        const newTags = importedTags.filter((tag) =>
          !state.tags.some((existing) => existing.toLocaleLowerCase("pt-BR") === tag.toLocaleLowerCase("pt-BR"))
        );
        if (state.tags.length + newTags.length > 100) {
          showToast("A importação excederia o limite de 100 tags deste perfil.");
          return;
        }
        const previous = cloneFinance();
        state.tags = state.tags.concat(newTags);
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
        const cardAction = event.target.closest("[data-card-action]");
        const tagBudgetAction = event.target.closest("[data-tag-budget-action]");
        const classificationAction = event.target.closest("[data-classification-delete]");
        const dialogViewButton = event.target.closest("[data-dialog-view]");
        const authModeButton = event.target.closest("[data-auth-mode]");
        if (dialogViewButton) {
          closeHelpModal();
          closeNotificationsModal();
          showView(dialogViewButton.dataset.dialogView);
          if (dialogViewButton.dataset.dialogTagType) {
            activeTagBudgetType = dialogViewButton.dataset.dialogTagType;
            renderTagBudgetDashboard();
          }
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
          if (action === "increase-budget") openPlanningModal("budget-add", id);
          if (action === "edit-budget") openPlanningModal("budget", id);
          if (action === "delete-budget") deleteBudget(id);
          if (action === "edit-goal") openPlanningModal("goal", id);
          if (action === "add-goal") openPlanningModal("goal-add", id);
          if (action === "delete-goal") deleteGoal(id);
          return;
        }
        if (tagBudgetAction) {
          if (tagBudgetAction.dataset.tagBudgetAction === "create") {
            openTagBudgetModal(tagBudgetAction.dataset.tagBudgetCreateType, null, tagBudgetAction.dataset.tagBudgetTag);
          }
          if (tagBudgetAction.dataset.tagBudgetAction === "edit") openTagBudgetModal(null, tagBudgetAction.dataset.tagBudgetId);
          if (tagBudgetAction.dataset.tagBudgetAction === "delete") deleteTagBudget(tagBudgetAction.dataset.tagBudgetId);
          return;
        }
        if (cardAction) {
          const cardId = cardAction.dataset.cardId;
          if (cardAction.dataset.cardAction === "invoice") openCardInvoice(cardId);
          if (cardAction.dataset.cardAction === "purchase") openCardPurchaseModal(cardId);
          if (cardAction.dataset.cardAction === "manual-invoice") openManualInvoiceModal(cardId);
          if (cardAction.dataset.cardAction === "edit") openCreditCardModal(cardId);
          if (cardAction.dataset.cardAction === "delete") deleteCreditCard(cardId);
          return;
        }
        if (classificationAction) {
          removeClassification(classificationAction.dataset.classificationName);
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
      document.getElementById("classification-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = document.getElementById("new-classification");
        if (await addClassification(input.value)) {
          input.value = "";
          input.focus();
        }
      });
      document.getElementById("entry-description").addEventListener("input", (event) =>
        capitalizeInput(event.currentTarget));
      document.getElementById("new-classification").addEventListener("input", (event) =>
        capitalizeInput(event.currentTarget));
      document.getElementById("entry-category").addEventListener("change", (event) => {
        const select = event.currentTarget;
        if (select.value !== "__add_classification__") {
          select.dataset.previousValue = select.value;
          return;
        }
        select.value = select.dataset.previousValue || "Outros";
        openClassificationModal("entry");
      });
      document.getElementById("tag-budget-tag").addEventListener("change", (event) => {
        const tagSelect = event.currentTarget;
        if (tagSelect.value !== "__add_tag__") {
          tagSelect.dataset.previousValue = tagSelect.value;
          return;
        }
        tagSelect.value = tagSelect.dataset.previousValue || state.tags[0] || "";
        openClassificationModal("tag-budget");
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
      document.getElementById("open-profile-settings").addEventListener("click", openProfileModal);
      document.getElementById("close-profile-modal").addEventListener("click", closeProfileModal);
      document.getElementById("toggle-password-change").addEventListener("click", () => {
        setPasswordChangeFormVisible(document.getElementById("change-password-form").hidden);
      });
      document.getElementById("change-password-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const message = document.getElementById("change-password-message");
        const showPasswordMessage = (text, isError) => {
          message.textContent = text;
          message.classList.toggle("error", Boolean(isError));
          message.hidden = !text;
        };
        const currentPassword = document.getElementById("current-password").value;
        const newPassword = document.getElementById("new-password").value;
        const confirmPassword = document.getElementById("confirm-new-password").value;
        if (newPassword !== confirmPassword) {
          showPasswordMessage("A confirmação não corresponde à nova senha.", true);
          document.getElementById("confirm-new-password").focus();
          return;
        }
        const submitButton = form.querySelector('button[type="submit"]');
        submitButton.disabled = true;
        showPasswordMessage("", false);
        try {
          await apiRequest("/api/me/password", {
            method: "POST",
            body: { currentPassword, newPassword }
          });
          form.reset();
          showPasswordMessage("Senha alterada. As outras sessões foram encerradas.", false);
        } catch (error) {
          showPasswordMessage("Não foi possível alterar a senha: " + error.message, true);
        } finally {
          submitButton.disabled = false;
        }
      });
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
        state = { accounts: [], cards: [], cardInvoices: [], transactions: [], budgets: [], goals: [], tagBudgets: [], monthlyExpenseLimit: 0, categories: DEFAULT_CATEGORIES.slice(), tags: [], balance: 0, invested: 0, invoiceBalance: 0, onboardingDismissed: false, sampleProfile: false };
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
      document.getElementById("new-tag-entry").addEventListener("click", () => openModal(activeTagBudgetType));
      document.getElementById("tag-budget-month").addEventListener("change", (event) => {
        selectedTagBudgetMonth = event.currentTarget.value;
        renderTagBudgetDashboard();
      });
      document.querySelectorAll(".tag-budget-switch [data-tag-budget-type]").forEach((button) =>
        button.addEventListener("click", () => {
          activeTagBudgetType = button.dataset.tagBudgetType;
          renderTagBudgetDashboard();
        }));
      document.getElementById("new-tag-budget").addEventListener("click", () => openTagBudgetModal(activeTagBudgetType));
      document.getElementById("manage-budget-tags").addEventListener("click", openClassificationModal);
      document.getElementById("set-monthly-expense-limit").addEventListener("click", openMonthlyExpenseLimitModal);
      document.getElementById("tag-budget-form").addEventListener("submit", saveTagBudget);
      document.getElementById("tag-budget-kind").addEventListener("change", updateTagBudgetModalType);
      document.getElementById("close-tag-budget-modal").addEventListener("click", closeTagBudgetModal);
      document.getElementById("cancel-tag-budget-modal").addEventListener("click", closeTagBudgetModal);
      document.getElementById("tag-budget-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "tag-budget-modal-backdrop") closeTagBudgetModal();
      });
      document.getElementById("monthly-limit-form").addEventListener("submit", saveMonthlyExpenseLimit);
      document.getElementById("close-monthly-limit-modal").addEventListener("click", closeMonthlyExpenseLimitModal);
      document.getElementById("cancel-monthly-limit-modal").addEventListener("click", closeMonthlyExpenseLimitModal);
      document.getElementById("monthly-limit-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "monthly-limit-modal-backdrop") closeMonthlyExpenseLimitModal();
      });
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
      document.getElementById("entry-expense-source").addEventListener("change", updateExpensePaymentFields);
      document.getElementById("add-credit-card").addEventListener("click", () => openCreditCardModal());
      document.getElementById("credit-card-form").addEventListener("submit", saveCreditCard);
      document.getElementById("close-credit-card-modal").addEventListener("click", closeCreditCardModal);
      document.getElementById("cancel-credit-card-modal").addEventListener("click", closeCreditCardModal);
      document.getElementById("credit-card-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "credit-card-modal-backdrop") closeCreditCardModal();
      });
      document.getElementById("manual-invoice-form").addEventListener("submit", saveManualInvoice);
      document.getElementById("manual-invoice-month").addEventListener("change", updateManualInvoiceAmount);
      document.getElementById("close-manual-invoice-modal").addEventListener("click", closeManualInvoiceModal);
      document.getElementById("cancel-manual-invoice-modal").addEventListener("click", closeManualInvoiceModal);
      document.getElementById("manual-invoice-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "manual-invoice-modal-backdrop") closeManualInvoiceModal();
      });
      document.getElementById("card-invoice-month").addEventListener("change", renderCardInvoice);
      document.getElementById("close-card-invoice-modal").addEventListener("click", closeCardInvoice);
      document.getElementById("done-card-invoice").addEventListener("click", closeCardInvoice);
      document.getElementById("card-invoice-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "card-invoice-modal-backdrop") closeCardInvoice();
      });
      document.getElementById("pay-card-invoice").addEventListener("click", openCardPaymentModal);
      document.getElementById("card-payment-form").addEventListener("submit", saveCardPayment);
      document.getElementById("close-card-payment-modal").addEventListener("click", closeCardPaymentModal);
      document.getElementById("cancel-card-payment-modal").addEventListener("click", closeCardPaymentModal);
      document.getElementById("card-payment-modal-backdrop").addEventListener("click", (event) => {
        if (event.target.id === "card-payment-modal-backdrop") closeCardPaymentModal();
      });
      document.getElementById("withdrawal-asset").addEventListener("change", () => {
        const assets = getRegisteredAssets(editingTransactionId);
        const asset = assets[Number(document.getElementById("withdrawal-asset").value)];
        const amountInput = document.getElementById("entry-amount");
        if (asset) amountInput.max = asset.amount;
        else amountInput.removeAttribute("max");
      });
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
        closeTagBudgetModal();
        closeMonthlyExpenseLimitModal();
        closeProfileModal();
        closeHelpModal();
        closeNotificationsModal();
        closeImportPreview();
        closeCreditCardModal();
        closeManualInvoiceModal();
        closeCardInvoice();
        closeCardPaymentModal();
      });

      document.getElementById("entry-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const entryType = activeType;
        const usingCreditCard = entryType === "expense" &&
          document.getElementById("entry-expense-source").value === "card";
        if (entryType !== "account" && !state.accounts.length && !usingCreditCard) {
          showToast("Crie uma conta para este perfil antes de adicionar movimentações.");
          return;
        }
        if (!form.reportValidity()) return;
        const amount = readMoneyInput("entry-amount");
        if (!Number.isFinite(amount) || (entryType === "account" ? amount < 0 : amount <= 0)) {
          showToast(entryType === "account" ? "Informe um saldo igual ou maior que zero." : "Informe um valor maior que zero.");
          return;
        }
        if (entryType === "account") {
          const name = capitalizeFirstLetter(document.getElementById("entry-description").value);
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
          if (!await saveState(previous, document.getElementById("submit-entry"))) return;
          renderStats();
          renderAccounts();
          closeModal();
          showToast(wasEditing ? "Conta atualizada com sucesso." : "Conta criada com sucesso.");
          return;
        }
        const transactionIndex = editingTransactionId
          ? state.transactions.findIndex((item) => String(item.id) === editingTransactionId)
          : -1;
        if (editingTransactionId && transactionIndex < 0) {
          showToast("Não foi possível localizar essa movimentação.");
          return;
        }
        const previousTransaction = transactionIndex >= 0 ? state.transactions[transactionIndex] : null;
        const withdrawalAssets = entryType === "withdrawal"
          ? getRegisteredAssets(previousTransaction && previousTransaction.type === "withdrawal" ? previousTransaction.id : null)
          : [];
        const selectedWithdrawalAsset = entryType === "withdrawal"
          ? withdrawalAssets[Number(document.getElementById("withdrawal-asset").value)]
          : null;
        if (entryType === "withdrawal" && !selectedWithdrawalAsset) {
          showToast("Selecione um ativo com saldo de aportes disponível.");
          return;
        }
        if (entryType === "withdrawal" && amount > Math.round(selectedWithdrawalAsset.amount * 100) / 100) {
          showToast("A retirada não pode superar o saldo de aportes disponível neste ativo.");
          return;
        }
        const category = capitalizeFirstLetter(entryType === "contribution"
          ? document.getElementById("entry-asset").value
          : entryType === "withdrawal"
            ? selectedWithdrawalAsset.category
            : document.getElementById("entry-category").value);
        const selectedCard = usingCreditCard ? getCardById(document.getElementById("entry-card").value) : null;
        if (usingCreditCard && (!selectedCard || selectedCard.mode !== "tracked")) {
          showToast("Selecione um cartão configurado para controle completo.");
          return;
        }
        const usesUnifiedClassification = entryType === "expense" || entryType === "income";
        if (usesUnifiedClassification &&
            !state.tags.some((tag) => tag.toLocaleLowerCase("pt-BR") === category.toLocaleLowerCase("pt-BR")) &&
            state.tags.length >= 100) {
          showToast("O limite de 100 tags foi atingido; remova uma tag antes de usar uma nova classificação.");
          return;
        }
        const sourceAccount = usingCreditCard ? "" : document.getElementById("entry-account").value;
        if (entryType !== "account" && !usingCreditCard &&
            !state.accounts.some((item) => item.name === sourceAccount)) {
          showToast("Selecione uma conta válida para esta movimentação.");
          return;
        }
        const account = usingCreditCard
          ? "Cartão · " + selectedCard.name
          : entryType === "contribution" ? sourceAccount + " → Carteira de investimentos" : sourceAccount;
        const transactionDate = document.getElementById("entry-date").value;
        const transaction = {
          id: transactionIndex >= 0 ? state.transactions[transactionIndex].id : Date.now(),
          description: entryType === "withdrawal"
            ? capitalizeFirstLetter(selectedWithdrawalAsset.name)
            : capitalizeFirstLetter(document.getElementById("entry-description").value),
          category,
          account,
          date: transactionDate,
          amount: entryType === "income" || entryType === "withdrawal" ? amount : -amount,
          type: entryType,
          tags: usesUnifiedClassification
            ? [category]
            : previousTransaction ? transactionTags(previousTransaction) : [],
          counterparty: previousTransaction ? previousTransaction.counterparty || "" : "",
          paymentMethod: usingCreditCard ? "Cartão de crédito" : previousTransaction ? previousTransaction.paymentMethod || "" : "",
          cardId: selectedCard ? String(selectedCard.id) : "",
          invoiceMonth: selectedCard ? invoiceMonthFor(selectedCard, transactionDate) : ""
        };
        if (previousTransaction && previousTransaction.type === "contribution") {
          const remainingAssetBalance = getAssetBalance(
            previousTransaction.description,
            previousTransaction.category,
            previousTransaction.id
          );
          const sameAsset = transaction.type === "contribution" &&
            getAssetKey(transaction.description, transaction.category) ===
              getAssetKey(previousTransaction.description, previousTransaction.category);
          if (remainingAssetBalance + (sameAsset ? getInvestmentChange(transaction) : 0) < -0.005) {
            showToast("Esse aporte está vinculado a retiradas. O saldo restante não pode ficar abaixo do valor já retirado.");
            return;
          }
        }
        if (!transaction.description || !transaction.date) {
          showToast("Preencha a descrição e a data.");
          return;
        }
        if (!cardInvoiceCoversPayments(previousTransaction, transaction)) {
          showToast("A alteração deixaria pagamentos maiores que o total da fatura. Desfaça os pagamentos primeiro.");
          return;
        }
        const source = state.accounts.find((item) => item.name === sourceAccount);
        if (!usingCreditCard && !source) {
          showToast("Selecione uma conta válida para esta movimentação.");
          return;
        }
        const previous = cloneFinance();
        const wasEditing = transactionIndex >= 0;
        if (usesUnifiedClassification &&
            !state.tags.some((tag) => tag.toLocaleLowerCase("pt-BR") === category.toLocaleLowerCase("pt-BR"))) {
          state.tags.push(category);
        }
        if (wasEditing) {
          adjustTransactionEffects(state.transactions[transactionIndex], -1);
          state.transactions[transactionIndex] = transaction;
        } else {
          state.transactions.push(transaction);
        }
        adjustTransactionEffects(transaction, 1);
        if (!await saveState(previous, document.getElementById("submit-entry"))) return;
        renderMonthOptions();
        renderTransactionMonthOptions();
        renderClassificationOptions();
        renderClassificationManager();
        renderStats();
        renderAccounts();
        renderCreditCards();
        renderBudgetAndGoals();
        renderMonthlySummary();
        renderStatement();
        closeModal();
        showToast(wasEditing
          ? "Movimentação atualizada e totais recalculados."
          : entryType === "contribution" ? "Aporte registrado e transferido para sua carteira."
            : entryType === "withdrawal" ? "Retirada registrada e transferida para a conta."
              : "Lançamento salvo com sucesso.");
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
        renderMonthOptions();
        renderMonthlySummary();
      });
      document.getElementById("export-transactions").addEventListener("click", () => {
        const typeLabels = { expense: "Despesa", income: "Receita", contribution: "Aporte", withdrawal: "Retirada", cardPayment: "Pagamento de fatura" };
        const header = ["Data", "Descrição", "Tipo de movimentação", "Categoria", "Tags", "Conta / destino", "Quem", "Forma de pagamento", "Valor"];
        const transactions = statementTransactions();
        const csvCell = (value, numeric) => {
          let text = String(value ?? "");
          if (!numeric && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
          return '"' + text.replace(/"/g, '""') + '"';
        };
        const csvRows = transactions.map((item) => {
          const dateParts = String(item.date || "").split("-");
          const formattedDate = dateParts.length === 3
            ? dateParts[2] + "/" + dateParts[1] + "/" + dateParts[0]
            : item.date;
          const amount = Number(item.amount);
          const formattedAmount = Number.isFinite(amount)
            ? amount.toLocaleString("pt-BR", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
                useGrouping: false
              })
            : "";
          return [
            csvCell(formattedDate),
            csvCell(item.description),
            csvCell(typeLabels[item.type] || "Não identificado"),
            csvCell(item.category),
            csvCell(transactionTags(item).join(", ")),
            csvCell(getTransactionAccountLabel(item)),
            csvCell(item.counterparty || ""),
            csvCell(item.paymentMethod || ""),
            csvCell(formattedAmount, true)
          ].join(";");
        });
        const csvHeader = header.map((value) => csvCell(value)).join(";");
        const blob = new Blob(["\ufeff" + [csvHeader].concat(csvRows).join("\r\n")], { type: "text/csv;charset=utf-8" });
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
        const withdrawals = totalFor("withdrawal");
        const cardPayments = totalFor("cardPayment");
        const result = income - expenses - contributions + withdrawals;
        const resultClass = result > 0 ? "positive" : result < 0 ? "negative" : "";
        const resultLabel = (result > 0 ? "+ " : result < 0 ? "− " : "") + money(Math.abs(result));
        const period = selectedTransactionMonth ? monthLabel(selectedTransactionMonth) : "Todos os meses";
        const generatedAt = new Intl.DateTimeFormat("pt-BR", {
          dateStyle: "short",
          timeStyle: "short"
        }).format(new Date());
        const userName = currentUser ? currentUser.name : "Usuário";
        document.getElementById("statement-print-header").innerHTML =
          '<div class="statement-print-brand"><img class="statement-print-mark" src="favicon.svg" alt="Usvi"><div><strong>Usvi</strong>' +
          '<small>Suas Finanças em equilíbrio</small></div></div><div class="statement-print-title">' +
          '<div><p>EXTRATO FINANCEIRO</p><h1>Movimentações</h1><span>Período: ' + escapeHtml(period) +
          '</span></div><div class="statement-print-meta"><strong>' + escapeHtml(userName) +
          '</strong><span>Gerado em ' + escapeHtml(generatedAt) + '</span></div></div>' +
          '<div class="statement-print-summary"><article><small>Movimentações</small><strong>' +
          transactions.length + '</strong></article><article><small>Receitas</small><strong class="positive">' +
          money(income) + '</strong></article><article><small>Despesas</small><strong class="negative">' +
          money(expenses) + '</strong></article><article><small>Aportes</small><strong>' +
          money(contributions) + '</strong></article><article><small>Retiradas</small><strong>' +
          money(withdrawals) + '</strong></article><article><small>Pagamentos de fatura</small><strong>' +
          money(cardPayments) + '</strong></article><article><small>Resultado do período</small><strong class="' +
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
      document.getElementById("send-statement-email").addEventListener("click", async (event) => {
        const button = event.currentTarget;
        const originalText = button.textContent;
        const cooldownSeconds = Math.ceil((statementEmailCooldownUntil - Date.now()) / 1000);
        if (cooldownSeconds > 0) {
          showToast("Aguarde " + cooldownSeconds + " segundo(s) antes de enviar outro extrato.");
          return;
        }
        button.disabled = true;
        button.textContent = "Enviando...";
        try {
          await apiRequest("/api/me/statement/email", {
            method: "POST",
            body: {
              month: selectedTransactionMonth,
              generatedAt: new Intl.DateTimeFormat("pt-BR", {
                dateStyle: "short",
                timeStyle: "short"
              }).format(new Date())
            }
          });
          statementEmailCooldownUntil = Date.now() + 60 * 1000;
          const updateCooldown = () => {
            const remaining = Math.ceil((statementEmailCooldownUntil - Date.now()) / 1000);
            if (remaining <= 0) {
              button.disabled = false;
              button.textContent = originalText;
              return;
            }
            button.textContent = "Aguarde " + remaining + "s";
            window.setTimeout(updateCooldown, 250);
          };
          updateCooldown();
          showToast("Extrato enviado para " + currentUser.email + ".");
        } catch (error) {
          if (error.retryAfter) {
            statementEmailCooldownUntil = Date.now() + Number(error.retryAfter) * 1000;
            const updateCooldown = () => {
              const remaining = Math.ceil((statementEmailCooldownUntil - Date.now()) / 1000);
              if (remaining <= 0) {
                button.disabled = false;
                button.textContent = originalText;
                return;
              }
              button.textContent = "Aguarde " + remaining + "s";
              window.setTimeout(updateCooldown, 250);
            };
            updateCooldown();
          } else {
            button.disabled = false;
            button.textContent = originalText;
          }
          showToast("Não foi possível enviar o extrato: " + error.message);
        }
      });
      document.getElementById("manage-categories").addEventListener("click", openClassificationModal);
      document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
      document.getElementById("theme-toggle-shortcut").addEventListener("click", toggleTheme);
      document.getElementById("import-file").addEventListener("click", () => document.getElementById("file-input").click());
      document.getElementById("file-input").addEventListener("change", handleImportFile);
      document.getElementById("clear-data").addEventListener("click", async () => {
        if (!await confirmAction("Limpar dados", "Limpar todos os dados financeiros desta conta? Esta ação não pode ser desfeita.", "Limpar dados")) return;
        const previous = cloneFinance();
        state = { accounts: [], cards: [], cardInvoices: [], transactions: [], budgets: [], goals: [], tagBudgets: [], monthlyExpenseLimit: 0, categories: DEFAULT_CATEGORIES.slice(), tags: [], balance: 0, invested: 0, invoiceBalance: 0, onboardingDismissed: false, sampleProfile: false };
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
      window.addEventListener("resize", () => {
        if (document.getElementById("view-tags").classList.contains("active") && selectedTagBudgetMonth) {
          renderTagFlowChart(activeTagBudgetType, selectedTagBudgetMonth);
        }
      });
      initializeApp();
    }());
