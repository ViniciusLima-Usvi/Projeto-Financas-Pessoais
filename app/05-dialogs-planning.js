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

