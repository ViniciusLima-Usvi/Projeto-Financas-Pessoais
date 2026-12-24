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

