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

