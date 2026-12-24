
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

