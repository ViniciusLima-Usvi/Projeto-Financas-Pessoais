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
